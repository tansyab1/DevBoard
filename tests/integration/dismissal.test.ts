import { eq, sql } from "drizzle-orm";
import { beforeEach, describe, expect, test, vi } from "vitest";
import * as dismissalRoute from "@/app/api/v1/inbox-items/[itemId]/dismissal/route";
import * as listRoute from "@/app/api/v1/inbox-items/route";
import type * as RequireOwnerModule from "@/features/auth/application/require-owner";
import { sessionCookie } from "@/features/auth/domain/session";
import { createSession } from "@/features/auth/infrastructure/sessions";
import type { Database } from "@/platform/db";
import type * as DatabaseModule from "@/platform/db";
import { deleteWithLock, signInWithLock } from "@/platform/db/instance-lock";
import { activityItems, apps, inboxDismissals, instanceState } from "@/platform/db/schema";
import type { components } from "@/platform/http/api-types.gen";
import { type AppRow, createFactories, type ItemRow } from "@/tests/factories";
import { insertRows, signInOwner, writeRows } from "@/tests/factories/write";
import { expectContractResponse } from "@/tests/helpers/contract";
import {
  backendOf,
  deleteEverything,
  deletionFirst,
  track,
  waitBehind,
  writerFirst,
} from "@/tests/support/deletion-race";
import { setupPostgres, type TestDatabase } from "./support/postgres";
import { APP_URL, newClient, OWNER, OWNER_ID, stubWebSettings } from "./support/web";

/* `PUT` and `DELETE /api/v1/inbox-items/{itemId}/dismissal` (R-029) with a real database. */

const { getWebDatabase } = vi.hoisted(() => ({ getWebDatabase: vi.fn<() => Database>() }));
vi.mock("@/platform/db", async (importOriginal) => ({
  ...(await importOriginal<typeof DatabaseModule>()),
  getWebDatabase,
}));
const { afterCheck } = vi.hoisted(() => ({ afterCheck: vi.fn(async () => {}) }));
// Lets something happen between a check of the session and the write.
vi.mock("@/features/auth/application/require-owner", async (importOriginal) => {
  const original = await importOriginal<typeof RequireOwnerModule>();
  return {
    ...original,
    requireOwner: (...given: Parameters<typeof original.requireOwner>) =>
      original.requireOwner(...given).then(afterCheck),
  };
});

const PATH = "/api/v1/inbox-items/{itemId}/dismissal";
const NO_ID = "00000000-0000-4000-8000-000000000000";
const HOUR = 3_600_000;

const postgres = setupPostgres();
let database: TestDatabase;
let db: Database;
let cookie: string;
let now: Date;
let make: ReturnType<typeof createFactories>;
let app: AppRow;
let item: ItemRow;

const ago = (duration: number) => new Date(now.getTime() - duration);

beforeEach(async () => {
  stubWebSettings();
  afterCheck.mockReset().mockResolvedValue(undefined);
  database = await postgres.createDatabase();
  db = database.app;
  getWebDatabase.mockReturnValue(db);
  const [clock] = await db
    .select({ now: sql`now()`.mapWith(apps.lastSyncedAt) })
    .from(instanceState);
  now = clock?.now ?? new Date(Number.NaN);
  make = createFactories({ now });
  app = make.app();
  item = make.activityItem(app, { openedAt: ago(3 * HOUR), lastActivityAt: ago(2 * HOUR) });
  await signInOwner(db, make.ownerProfile({ githubUserId: OWNER_ID }));
  const token = await signInWithLock(db, (tx) => createSession(tx, OWNER));
  cookie = sessionCookie(token, APP_URL).split(";")[0] ?? "";
  await store([item]);
});

const store = (items: readonly ItemRow[]) =>
  writeRows(db, async (tx) => {
    await insertRows(tx, apps, [app]);
    await insertRows(tx, activityItems, items);
  });
/** What a sync stores when somebody comments. */
const comment = (at: Date) =>
  writeRows(db, async (tx) => {
    await tx
      .update(activityItems)
      .set({ lastActivityAt: at })
      .where(eq(activityItems.id, String(item.id)));
  });

const ask = (method: "PUT" | "DELETE", itemId = String(item.id), headers = {}) =>
  dismissalRoute[method](
    new Request(new URL("/api/v1/inbox-items/one/dismissal", APP_URL), {
      method,
      headers: { Cookie: cookie, Origin: APP_URL, ...newClient(), ...headers },
    }),
    { params: Promise.resolve({ itemId }) },
  );
async function expectAnswer(answer: Response, method: "PUT" | "DELETE", status: number) {
  await expectContractResponse(answer, { method, path: PATH, status });
}
const change = async (method: "PUT" | "DELETE") => expectAnswer(await ask(method), method, 204);
async function refuse(answer: Response, method: "PUT" | "DELETE", status: number, code: string) {
  await expectAnswer(answer, method, status);
  expect(await answer.json()).toMatchObject({ code });
}
async function inbox(query = "") {
  const url = new URL(`/api/v1/inbox-items${query}`, APP_URL);
  const headers = { Cookie: cookie, ...newClient() };
  const answer = await listRoute.GET(new Request(url, { headers }), {
    params: Promise.resolve({}),
  });
  const { data, meta } = (await answer.json()) as {
    data: components["schemas"]["InboxItem"][];
    meta: { total: number };
  };
  return { items: data.map(({ id, isDismissed }) => ({ id, isDismissed })), total: meta.total };
}
const dismissals = () => db.select().from(inboxDismissals);

const NOTHING = { items: [], total: 0 };
const waiting = () => ({ items: [{ id: item.id, isDismissed: false }], total: 1 });

test("a dismissed item leaves the inbox, and shows as dismissed when the owner asks for it", async () => {
  await change("PUT");
  expect(await inbox()).toEqual(NOTHING);
  expect((await inbox("?dismissed=true")).items).toEqual([{ id: item.id, isDismissed: true }]);
  const [stored] = await dismissals();
  expect(stored).toMatchObject({ itemId: item.id, activityMarker: ago(2 * HOUR) });
  expect(Math.abs(Date.now() - Number(stored?.dismissedAt))).toBeLessThan(HOUR);
});

test("Restore brings it back, and each request can come twice", async () => {
  await change("DELETE");
  await change("PUT");
  await change("PUT");
  expect(await inbox()).toEqual(NOTHING);
  await change("DELETE");
  await change("DELETE");
  expect(await inbox()).toEqual(waiting());
  expect(await dismissals()).toEqual([]);
});

test("new activity brings it back, and it can be dismissed again", async () => {
  await change("PUT");
  // A sync that finds nothing new.
  await comment(ago(2 * HOUR));
  expect(await inbox()).toEqual(NOTHING);

  await comment(ago(HOUR));
  expect(await inbox()).toEqual(waiting());

  await change("PUT");
  expect(await inbox()).toEqual(NOTHING);
  expect(await dismissals()).toMatchObject([{ activityMarker: ago(HOUR) }]);
});

test("a time with microseconds, which JavaScript would cut, does not count as new activity", async () => {
  await db.execute(
    sql`update activity_items set last_activity_at = date_trunc('second', now()) + interval '123456 microseconds'`,
  );
  await change("PUT");
  expect(await inbox()).toEqual(NOTHING);
});

test("only the item itself changes", async () => {
  const other = make.activityItem(app, { openedAt: ago(HOUR) });
  await writeRows(db, async (tx) => {
    await insertRows(tx, activityItems, [other]);
  });
  await change("PUT");
  expect((await inbox()).items).toEqual([{ id: other.id, isDismissed: false }]);
  await expectAnswer(await ask("PUT", String(other.id)), "PUT", 204);
  await change("DELETE");
  expect(await inbox()).toEqual(waiting());
});

describe.each(["PUT", "DELETE"] as const)("%s", (method) => {
  test.each([NO_ID, "nonsense", "7", "0".repeat(64)])("no such item: %s", async (id) => {
    await refuse(await ask(method, id), method, 404, "not_found");
    expect(await dismissals()).toEqual([]);
  });

  test("an ID that the contract does not allow", async () => {
    await refuse(await ask(method, "0".repeat(65)), method, 422, "validation_failed");
  });

  test("needs a session, and refuses another site", async () => {
    const signedOut = await ask(method, undefined, { Cookie: "" });
    await refuse(signedOut, method, 401, "unauthenticated");
    const foreign = await ask(method, undefined, { Origin: "https://evil.test" });
    await refuse(foreign, method, 403, "csrf_rejected");
    expect(await dismissals()).toEqual([]);
  });

  test("a deletion and a new setup after the last check of the session refuse the change", async () => {
    // The first check is that of the kit.
    afterCheck.mockResolvedValueOnce(undefined).mockImplementationOnce(async () => {
      await deleteWithLock(db, deleteEverything);
      await db.update(instanceState).set({ status: "active" });
      await store([item]);
    });
    await refuse(await ask(method), method, 401, "unauthenticated");
    expect(await dismissals()).toEqual([]);
  });
});

test("an item of a hidden app is not there, as in the inbox, and keeps its dismissal", async () => {
  const hide = (visibility: "hidden" | "visible") =>
    writeRows(db, async (tx) => {
      await tx
        .update(apps)
        .set({ visibility, hiddenAt: visibility === "hidden" ? sql`now()` : null });
    });
  await hide("hidden");
  await refuse(await ask("PUT"), "PUT", 404, "not_found");
  expect(await db.select().from(inboxDismissals)).toEqual([]);

  await hide("visible");
  await change("PUT");
  await hide("hidden");
  await refuse(await ask("DELETE"), "DELETE", 404, "not_found");
  expect(await db.select().from(inboxDismissals)).toHaveLength(1);
});

test("a dismissal that waits for a deletion is not stored", async () => {
  const race = await deletionFirst(database, () => ask("PUT"));
  expect(race.writer.status).toBe("fulfilled");
  if (race.writer.status === "fulfilled") {
    await refuse(race.writer.value, "PUT", 401, "unauthenticated");
  }
  expect(race.tablesWithRows).toEqual([]);
});

test("a dismissal that has the lock first leaves nothing", async () => {
  const race = await writerFirst(database, inboxDismissals, () => ask("PUT"));
  expect(race.writer).toMatchObject({ status: "fulfilled", value: { status: 204 } });
  expect(race.tablesWithRows).toEqual([]);
});

test("a dismissal that waits for a purge of the app finds no item", async () => {
  const { running } = await database.owner.transaction(async (purge) => {
    await purge.delete(apps).where(eq(apps.id, String(app.id)));
    const started = track(ask("PUT"));
    await waitBehind(database.owner, await backendOf(purge), started, "wait for the purge");
    return { running: started };
  });
  const [end] = [await running.settled];
  expect(end.status).toBe("fulfilled");
  if (end.status === "fulfilled") await refuse(end.value, "PUT", 404, "not_found");
});

test("activity that a sync stores while the dismissal is written counts as new", async () => {
  const { running } = await database.owner.transaction(async (barrier) => {
    await barrier.execute(sql`lock table ${inboxDismissals} in share mode`);
    const started = track(ask("PUT"));
    await waitBehind(database.owner, await backendOf(barrier), started, "wait at the write");
    await comment(ago(HOUR));
    return { running: started };
  });
  expect(await running.settled).toMatchObject({ value: { status: 204 } });
  expect(await inbox()).toEqual(waiting());
});
