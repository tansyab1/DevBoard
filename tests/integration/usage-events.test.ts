import { eq, sql } from "drizzle-orm";
import { beforeEach, describe, expect, test, vi } from "vitest";
import { recordUsageEvent, type UsageEvent } from "@/features/usage/application";
import type { Database } from "@/platform/db";
import {
  readInstanceState,
  signInWithLock,
  writeWithLock,
  type LockedTransaction,
} from "@/platform/db/instance-lock";
import { apps, instanceState, ownerProfile, usageEvents } from "@/platform/db/schema";
import { logger } from "@/platform/logging";
import { backendOf, deletionFirst, track, waitBehind, writerFirst } from "../support/deletion-race";
import { setupPostgres, type TestDatabase } from "./support/postgres";
import { newApp, present } from "./support/schema";
import { OWNER } from "./support/web";

const postgres = setupPostgres();
let database: TestDatabase;
let db: Database;
let generation: number;

beforeEach(async () => {
  database = await postgres.createDatabase();
  db = database.app;
  await db.update(instanceState).set({ status: "active" });
  generation = (await readInstanceState(db)).dataGeneration;
});

const STARTED: UsageEvent = { name: "session_started", fields: {} };
const record = (event: UsageEvent) => recordUsageEvent(db, { generation, event });
const stored = () =>
  db
    .select({ event: usageEvents.event, appId: usageEvents.appId, fields: usageEvents.fields })
    .from(usageEvents);
async function insertApp(): Promise<string> {
  const [app] = await database.owner.insert(apps).values(newApp()).returning({ id: apps.id });
  return present(app).id;
}
const syncOf = (appId: string): UsageEvent => ({
  name: "sync_completed",
  fields: { appId, trigger: "manual", durationMs: 1200 },
});

describe("every producer can store its event", () => {
  test("the app stands in its column and nowhere else", async () => {
    const appId = await insertApp();

    expect(await record(syncOf(appId))).toBe(true);
    expect(await stored()).toEqual([
      { event: "sync_completed", appId, fields: { trigger: "manual", duration_ms: 1200 } },
    ]);
  });

  test("each of the nine", async () => {
    const appId = await insertApp();
    const events: UsageEvent[] = [
      STARTED,
      { name: "github_connected", fields: {} },
      { name: "import_completed", fields: { repoCount: 2, failedCount: 0, durationMs: 1 } },
      { name: "overview_viewed", fields: { appCount: 2, renderMs: 40 } },
      syncOf(appId),
      {
        name: "sync_failed",
        fields: { appId, trigger: "import", durationMs: 1, reason: "github_error" },
      },
      { name: "inbox_item_opened", fields: { appId, kind: "issue" } },
      { name: "rate_limit_sampled", fields: { resource: "rest", remaining: 1, limit: 5000 } },
      { name: "rate_limit_hit", fields: { resource: "graphql", kind: "primary" } },
    ];

    for (const event of events) expect(await record(event)).toBe(true);
    expect((await stored()).map(({ event }) => event)).toEqual(usageEvents.event.enumValues);
  });
});

describe("a refused event does not break the action", () => {
  const signIn = (after?: () => Promise<unknown>) =>
    signInWithLock(db, async (tx, state) => {
      await tx.insert(ownerProfile).values(OWNER);
      await after?.();
      return state.dataGeneration;
    });
  const owners = async () => (await db.select().from(ownerProfile)).length;

  test("one with free text", async () => {
    const warn = vi.spyOn(logger, "warn").mockReturnValue(undefined);
    const text = "some-owner/secret-repo";
    const event = { name: "session_started", fields: { [text]: { note: text } } };
    await signIn();

    expect(await record(event as unknown as UsageEvent)).toBe(false);
    expect(await stored()).toEqual([]);
    expect(await owners()).toBe(1);
    expect(warn.mock.calls).toEqual([["A usage event was refused.", { event: "session_started" }]]);
  });

  test("one that the database refuses, while the action still runs", async () => {
    const warn = vi.spyOn(logger, "warn").mockReturnValue(undefined);
    await database.owner.execute(sql`alter table usage_events rename to elsewhere`);

    // Not how to call it. This shows that the error stays outside the transaction of the action.
    await signIn(async () => expect(await record(STARTED)).toBe(false));

    expect(await owners()).toBe(1);
    expect(warn).toHaveBeenCalledExactlyOnceWith(
      "A usage event was not stored.",
      { event: "session_started" },
      expect.objectContaining({ cause: expect.objectContaining({ code: "42P01" }) as unknown }),
    );
  });

  test("one after a sign-in, as T-029 stores it", async () => {
    await db.update(instanceState).set({ status: "unconfigured" });
    const atSignIn = await signInWithLock(db, async (tx, state) => {
      await tx.insert(ownerProfile).values(OWNER);
      await tx.update(instanceState).set({ status: "onboarding" });
      return state.dataGeneration;
    });

    expect(await recordUsageEvent(db, { generation: atSignIn, event: STARTED })).toBe(true);
    expect(await stored()).toEqual([{ event: "session_started", appId: null, fields: {} }]);
  });

  test("the transaction of an action is not accepted", () => {
    // @ts-expect-error a failure in it would end the action
    void ((tx: LockedTransaction) => recordUsageEvent(tx, { generation, event: STARTED }));
  });
});

describe("a usage event that waits for a deletion is discarded, and so is one of a deleted app", () => {
  test("the deletion has the lock first", async () => {
    const appId = await insertApp();

    const result = await deletionFirst(database, () => record(syncOf(appId)));

    expect(result).toEqual({ writer: { status: "fulfilled", value: false }, tablesWithRows: [] });
  });

  test("also if the owner has signed in again before it is written", async () => {
    await deletionFirst(database, () => record(STARTED));
    await db.update(instanceState).set({ status: "onboarding" });

    expect(await record(STARTED)).toBe(false);
    expect(await stored()).toEqual([]);
  });

  test("the event has the lock first: it is deleted too", async () => {
    const appId = await insertApp();

    const result = await writerFirst(database, usageEvents, () => record(syncOf(appId)));

    expect(result).toEqual({ writer: { status: "fulfilled", value: true }, tablesWithRows: [] });
  });

  test("the app is gone", async () => {
    const warn = vi.spyOn(logger, "warn");
    const appId = await insertApp();
    await database.owner.delete(apps).where(eq(apps.id, appId));

    expect(await record(syncOf(appId))).toBe(false);
    expect(await stored()).toEqual([]);
    expect(warn).not.toHaveBeenCalled();
  });

  test("the app goes while the event waits for its row", async () => {
    const appId = await insertApp();

    const { running } = await writeInPurge(async (tx) => {
      await tx.delete(apps).where(eq(apps.id, appId));
      const event = track(record(syncOf(appId)));
      await waitBehind(database.owner, await backendOf(tx), event, "wait for the app");
      return { running: event };
    });

    expect(await running.settled).toEqual({ status: "fulfilled", value: false });
    expect(await stored()).toEqual([]);
  });

  test("the app goes later: the event stays and keeps no trace of it", async () => {
    const appId = await insertApp();
    await record(syncOf(appId));

    await writeInPurge((tx) => tx.delete(apps).where(eq(apps.id, appId)));

    expect(await stored()).toEqual([
      { event: "sync_completed", appId: null, fields: { trigger: "manual", duration_ms: 1200 } },
    ]);
  });

  async function writeInPurge<T>(write: (tx: LockedTransaction) => Promise<T>): Promise<T> {
    const result = await writeWithLock(db, { lock: "no key update", generation }, write);
    if (result.outcome === "refused") throw new Error("The purge was refused.");
    return result.value;
  }
});
