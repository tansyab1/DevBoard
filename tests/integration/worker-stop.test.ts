import { sql } from "drizzle-orm";
import { describe, expect, test } from "vitest";
import { writeWithLock } from "@/platform/db/instance-lock";
import { instanceState, syncPauses, workerState } from "@/platform/db/schema";
import { deletionFirst } from "@/tests/support/deletion-race";
import { beat, takeOver } from "@/worker/heartbeat";
import { recordWorkerStop } from "@/worker/worker-stop";
import { setupPostgres, type TestDatabase } from "./support/postgres";
import {
  PLAIN_KEY,
  runInProcess,
  startReal,
  temporaryFile,
  workerSettings,
} from "./support/worker";
import { setupBundle } from "./support/worker-bundle";

const WORKING = "the worker works";
const STANDBY = "the worker stands by, because another one holds the lock";
const TAKEOVER_MS = 15_000;
const RETRY_MS = 2_000;
const MINUTE_MS = 60_000;
const REAL_TEST_MS = 300_000;

const postgres = setupPostgres();
const bundle = setupBundle();

const setStatus = ({ owner }: TestDatabase, status: "active" | "onboarding") =>
  owner.update(instanceState).set({ status });

async function activeInstance(): Promise<TestDatabase> {
  const database = await postgres.createDatabase();
  await setStatus(database, "active");
  return database;
}

async function stateOf({ app }: TestDatabase) {
  const [state] = await app.select().from(workerState);
  if (!state) throw new Error("There is no heartbeat.");
  return state;
}

const stopsOf = ({ app }: TestDatabase) =>
  app
    .select({
      kind: syncPauses.kind,
      startedAt: syncPauses.startedAt,
      endedAt: syncPauses.endedAt,
    })
    .from(syncPauses)
    .orderBy(syncPauses.startedAt);

/** Moves the last heartbeat, as if the time had passed since. */
async function lastSeen({ owner }: TestDatabase, minutesAgo: number): Promise<Date> {
  const seenAt = new Date(Date.now() - minutesAgo * MINUTE_MS);
  const now = { startedAt: seenAt, seenAt };
  await owner
    .insert(workerState)
    .values(now)
    .onConflictDoUpdate({ target: workerState.onlyRow, set: now });
  return seenAt;
}

/** The time from the last heartbeat to the first one of the worker that works now. */
const stopSince = async (database: TestDatabase, startedAt: Date) => ({
  kind: "worker_stop",
  startedAt,
  endedAt: (await stateOf(database)).startedAt,
});

/** Records in a transaction whose `now()` is exactly this long after the last heartbeat. */
async function gapOf(interval: string) {
  const database = await activeInstance();
  await writeWithLock(database.app, { lock: "key share", generation: 0 }, async (transaction) => {
    const seenAt = sql`now() - ${interval}::interval`;
    const [last] = await transaction
      .insert(workerState)
      .values({ startedAt: seenAt, seenAt })
      .returning();
    await recordWorkerStop(transaction, last?.seenAt);
  });
  return stopsOf(database);
}

test("a gap of 11 seconds is recorded and one of 10 is not", async () => {
  const [stop, ...others] = await gapOf("11 seconds");
  expect(others).toEqual([]);
  expect(stop?.kind).toBe("worker_stop");
  expect(Number(stop?.endedAt) - Number(stop?.startedAt)).toBe(11_000);

  expect(await gapOf("10.000001 seconds")).toHaveLength(1);
  expect(await gapOf("10 seconds")).toEqual([]);
});

test("the first start after unconfigured records nothing", async () => {
  const database = await postgres.createDatabase();
  // The worker runs all the time, and starts once more after the sign-in.
  await takeOver(database.app);
  await beat(database.app);
  await setStatus(database, "onboarding");
  await takeOver(database.app);
  await beat(database.app);
  expect(await stopsOf(database)).toEqual([]);

  // From now on stops count.
  const seenAt = await lastSeen(database, 3);
  await takeOver(database.app);
  expect(await stopsOf(database)).toEqual([await stopSince(database, seenAt)]);
});

test("a waiting standby does not hide a stop", async () => {
  const database = await activeInstance();
  const holder = runInProcess({ databaseUrl: database.appUrl });
  await holder.reached(TAKEOVER_MS);
  holder.advance(TAKEOVER_MS);
  await holder.said(WORKING);
  const standby = runInProcess({ databaseUrl: database.appUrl });
  await standby.said(STANDBY);

  holder.stop();
  await holder.ended;
  const seenAt = await lastSeen(database, 3);
  await standby.reached(RETRY_MS);
  standby.advance(RETRY_MS);
  await standby.reached(TAKEOVER_MS);
  expect((await stateOf(database)).seenAt).toEqual(seenAt);
  expect(await stopsOf(database)).toEqual([]);

  standby.advance(TAKEOVER_MS);
  await standby.said(WORKING);
  expect(await stopsOf(database)).toEqual([await stopSince(database, seenAt)]);
});

test("a heartbeat later than the clock of the database records nothing and does not stop the start", async () => {
  const database = await activeInstance();
  const future = await lastSeen(database, -3);
  expect(await takeOver(database.app)).toMatchObject({ outcome: "written" });
  expect(await stopsOf(database)).toEqual([]);
  expect((await stateOf(database)).seenAt.getTime()).toBeLessThan(future.getTime());
});

test("a stop that waits for a deletion is not recorded", async () => {
  const [kept, deleted] = await Promise.all([activeInstance(), activeInstance()]);
  await lastSeen(kept, 3);
  await takeOver(kept.app);
  expect(await stopsOf(kept)).toHaveLength(1);

  await lastSeen(deleted, 3);
  const { writer, tablesWithRows } = await deletionFirst(deleted, () => takeOver(deleted.app));
  expect(writer).toEqual({
    status: "fulfilled",
    value: { outcome: "refused", reason: "unconfigured" },
  });
  expect(tablesWithRows).toEqual([]);
});

describe.concurrent("the real entry point", { timeout: REAL_TEST_MS }, () => {
  test("the real entry point records a stop of 3 minutes after a kill", async ({
    onTestFinished: onFinished,
  }) => {
    const database = await activeInstance();
    const settings = workerSettings(database.appUrl, temporaryFile(PLAIN_KEY, onFinished));
    const first = startReal({ bundle: bundle(), settings, onFinished });
    await first.said(WORKING);
    first.child.kill("SIGKILL");
    await first.exited;
    const seenAt = await lastSeen(database, 3);

    const second = startReal({ bundle: bundle(), settings, onFinished });
    await second.said(WORKING);
    expect(await stopsOf(database)).toEqual([await stopSince(database, seenAt)]);
  });

  test("a rolling restart is recorded once, from the last heartbeat to the first new one", async ({
    onTestFinished: onFinished,
  }) => {
    const database = await activeInstance();
    const settings = workerSettings(database.appUrl, temporaryFile(PLAIN_KEY, onFinished));
    const first = startReal({ bundle: bundle(), settings, onFinished });
    await first.said(WORKING);
    const second = startReal({ bundle: bundle(), settings, onFinished });
    await second.said(STANDBY);
    first.child.kill("SIGTERM");
    expect(await first.exited).toBe(0);
    const { seenAt } = await stateOf(database);

    await second.said(WORKING);
    const stop = await stopSince(database, seenAt);
    expect(await stopsOf(database)).toEqual([stop]);
    expect(stop.endedAt.getTime() - seenAt.getTime()).toBeGreaterThanOrEqual(TAKEOVER_MS - 5);
  });
});
