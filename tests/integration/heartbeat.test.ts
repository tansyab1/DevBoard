import { eq, sql } from "drizzle-orm";
import { beforeEach, describe, expect, test, vi } from "vitest";
import { instanceState, rateLimitState, syncPauses, workerState } from "@/platform/db/schema";
import { createLogger } from "@/platform/logging";
import {
  backendOf,
  deletionFirst,
  track,
  waitBehind,
  writerFirst,
} from "@/tests/support/deletion-race";
import type { WorkerContext } from "@/worker/context";
import { beat, startHeartbeat, takeOver } from "@/worker/heartbeat";
import { recordWorkerStop } from "@/worker/worker-stop";
import { setupPostgres, type TestDatabase } from "./support/postgres";
import {
  manualClock,
  PLAIN_KEY,
  runInProcess,
  startReal,
  temporaryFile,
  workerSettings,
} from "./support/worker";
import { setupBundle } from "./support/worker-bundle";

vi.mock("@/worker/worker-stop", () => ({ recordWorkerStop: vi.fn() }));

const WORKING = "the worker works";
const STANDBY = "the worker stands by, because another one holds the lock";
const FAILED = "the heartbeat was not written";
const TAKEOVER_MS = 15_000;
const RETRY_MS = 2_000;
const INTERVAL_MS = 10_000;
const STOP_LIMIT_MS = 2_000;
const MINUTE_MS = 60_000;
const REAL_TEST_MS = 300_000;

const postgres = setupPostgres();
const bundle = setupBundle();

beforeEach(() => {
  vi.mocked(recordWorkerStop).mockResolvedValue();
});

async function activeInstance(): Promise<TestDatabase> {
  const database = await postgres.createDatabase();
  await database.owner.update(instanceState).set({ status: "active" });
  return database;
}

const ago = (minutes: number) => new Date(Date.now() - minutes * MINUTE_MS);
const LAST_SEEN = 3;

/** What a worker leaves when it is killed: its last heartbeat was 3 minutes ago. */
async function afterKill(): Promise<{ database: TestDatabase; lastSeen: Date }> {
  const database = await activeInstance();
  const lastSeen = ago(LAST_SEEN);
  await database.owner.insert(workerState).values({ startedAt: ago(60), seenAt: lastSeen });
  return { database, lastSeen };
}

const stateOf = async ({ app }: TestDatabase) => (await app.select().from(workerState))[0];

type PauseKind = (typeof syncPauses.$inferInsert)["kind"];
async function openPause({ owner }: TestDatabase, kind: PauseKind, startedAt: Date) {
  const [row] = await owner.insert(syncPauses).values({ kind, startedAt }).returning();
  if (!row) throw new Error("no row");
  return async () => {
    const [now] = await owner.select().from(syncPauses).where(eq(syncPauses.id, row.id));
    return now?.endedAt;
  };
}

const block = ({ owner }: TestDatabase, resource: "rest" | "graphql", blockedUntil: Date | null) =>
  owner
    .insert(rateLimitState)
    .values({ resource, limit: 5_000, blockedUntil })
    .onConflictDoUpdate({ target: rateLimitState.resource, set: { blockedUntil } });

async function working(database: TestDatabase) {
  const worker = runInProcess({ databaseUrl: database.appUrl });
  await worker.reached(TAKEOVER_MS);
  worker.advance(TAKEOVER_MS);
  await worker.said(WORKING);
  return worker;
}

/** Only the heartbeat, on the pool of the test. */
async function heartbeatOf(database: TestDatabase) {
  const time = manualClock();
  const lines: string[] = [];
  const context = {
    database: database.app,
    clock: time.clock,
    log: createLogger((line) => lines.push(line)),
  };
  const stop = await startHeartbeat(context as unknown as WorkerContext);
  await time.reached(INTERVAL_MS);
  return { ...time, lines, stop: async () => stop() };
}

/** Holds the row that every writer locks, while `work` runs. */
const whileLocked = <T>({ owner }: TestDatabase, work: (holder: number) => Promise<T>) =>
  owner.transaction(async (transaction) => {
    await transaction.execute(sql`select 1 from instance_state for update`);
    return work(await backendOf(transaction));
  });

const never = () => track(new Promise(() => {}));

test("a standby never writes seen_at", async () => {
  const database = await activeInstance();
  await working(database);
  const before = await stateOf(database);
  expect(before).toBeDefined();

  const standby = runInProcess({ databaseUrl: database.appUrl });
  await standby.said(STANDBY);
  // Its time passes, and that of the holder stands still.
  for (let attempt = 0; attempt < 10; attempt += 1) {
    await standby.reached(RETRY_MS);
    standby.advance(RETRY_MS);
  }
  await standby.reached(RETRY_MS);
  expect(await stateOf(database)).toEqual(before);
  expect(standby.database.$client.totalCount).toBe(0);
});

test("the worker writes seen_at at its start and every 10 seconds", async () => {
  const database = await activeInstance();
  const worker = await working(database);
  const first = await stateOf(database);
  expect(first?.seenAt).toEqual(first?.startedAt);

  let last = first?.seenAt ?? new Date();
  for (let count = 0; count < 3; count += 1) {
    await worker.reached(INTERVAL_MS);
    worker.advance(INTERVAL_MS - 1);
    expect((await stateOf(database))?.seenAt).toEqual(last);
    worker.advance(1);
    last = await vi.waitFor(async () => {
      const state = await stateOf(database);
      expect(state?.seenAt.getTime()).toBeGreaterThan(last.getTime());
      expect(state?.startedAt).toEqual(first?.startedAt);
      return state?.seenAt ?? last;
    });
  }
});

test(
  "the real entry point writes seen_at every 10 seconds",
  { timeout: REAL_TEST_MS },
  async () => {
    const database = await activeInstance();
    const settings = workerSettings(database.appUrl, temporaryFile(PLAIN_KEY));
    const worker = startReal({ bundle: bundle(), settings });
    await worker.said(WORKING);
    const seen: number[] = [];
    await vi.waitUntil(
      async () => {
        const time = (await stateOf(database))?.seenAt.getTime() ?? 0;
        if (time !== seen.at(-1)) seen.push(time);
        return seen.length === 4;
      },
      { timeout: 120_000, interval: 200 },
    );
    const gaps = seen.slice(1).map((time, index) => time - (seen[index] ?? 0));
    for (const gap of gaps) {
      expect(gap).toBeGreaterThanOrEqual(INTERVAL_MS - 50);
      // Twice the interval would mean that one was left out.
      expect(gap).toBeLessThan(2 * INTERVAL_MS);
    }
  },
);

describe("Killed during a pause", () => {
  test("an open outage row of a killed worker ends at the last heartbeat, before the first new one", async () => {
    const { database, lastSeen } = await afterKill();
    const outage = await openPause(database, "outage", ago(5));
    const partial = await openPause(database, "outage_partial", ago(10));

    await working(database);
    expect(await outage()).toEqual(lastSeen);
    expect(await partial()).toEqual(lastSeen);
    const state = await stateOf(database);
    expect(state?.seenAt.getTime()).toBeGreaterThan(lastSeen.getTime() + 2 * MINUTE_MS);
    expect(state?.startedAt).toEqual(state?.seenAt);
  });

  test("a pause that began after the last heartbeat ends at its start", async () => {
    const { database } = await afterKill();
    const start = ago(LAST_SEEN - 0.1);
    const outage = await openPause(database, "outage", start);
    await takeOver(database.app);
    expect(await outage()).toEqual(start);
  });

  test("a pause without any heartbeat ends at its start", async () => {
    const database = await activeInstance();
    const start = ago(5);
    const outage = await openPause(database, "outage", start);
    await takeOver(database.app);
    expect(await outage()).toEqual(start);
  });

  test("a pause that has ended stays as it is", async () => {
    const { database } = await afterKill();
    const [startedAt, endedAt] = [ago(20), ago(15)];
    await database.owner.insert(syncPauses).values([
      { kind: "outage", startedAt, endedAt },
      { kind: "rate_limit", startedAt, endedAt },
    ]);
    await block(database, "rest", ago(1));
    await takeOver(database.app);
    await beat(database.app);
    const rows = await database.app.select({ endedAt: syncPauses.endedAt }).from(syncPauses);
    expect(rows).toEqual([{ endedAt }, { endedAt }]);
  });

  test("an open rate_limit row stays open until blocked_until", async () => {
    const { database } = await afterKill();
    const pause = await openPause(database, "rate_limit", ago(5));
    await block(database, "rest", ago(4));
    await block(database, "graphql", ago(-10));

    const worker = await working(database);
    expect(await pause()).toBeNull();
    const before = await stateOf(database);
    await worker.reached(INTERVAL_MS);
    worker.advance(INTERVAL_MS);
    await vi.waitFor(async () => expect(await stateOf(database)).not.toEqual(before));
    expect(await pause()).toBeNull();

    // The time has come. The database has the clock, so the test moves the time that it stores.
    const until = ago(0);
    await block(database, "graphql", until);
    await worker.reached(INTERVAL_MS);
    worker.advance(INTERVAL_MS);
    await vi.waitFor(async () => expect(await pause()).toEqual(until));
  });

  test("a rate_limit row whose time passed while no worker ran ends at that time", async () => {
    const { database } = await afterKill();
    const pause = await openPause(database, "rate_limit", ago(5));
    const until = ago(1);
    await block(database, "rest", until);
    await takeOver(database.app);
    expect(await pause()).toEqual(until);
  });

  test("a rate_limit row without a stored time ends at the last heartbeat", async () => {
    const { database, lastSeen } = await afterKill();
    const pause = await openPause(database, "rate_limit", ago(5));
    await block(database, "rest", null);
    await takeOver(database.app);
    expect(await pause()).toEqual(lastSeen);
  });

  test("a rate_limit row whose stored time is removed ends at the next heartbeat", async () => {
    const { database } = await afterKill();
    const pause = await openPause(database, "rate_limit", ago(5));
    await block(database, "rest", ago(-10));
    await takeOver(database.app);
    await block(database, "rest", null);
    await beat(database.app);
    expect(await pause()).toEqual((await stateOf(database))?.seenAt);
  });

  test("a heartbeat leaves the pauses of its own worker alone", async () => {
    const { database } = await afterKill();
    await takeOver(database.app);
    const outage = await openPause(database, "outage", ago(0));
    const limit = await openPause(database, "rate_limit", ago(0));
    await block(database, "rest", ago(1));
    await beat(database.app);
    expect(await outage()).toBeNull();
    expect(await limit()).toBeNull();
  });
});

describe("the recording of a stop", () => {
  test("gets the last heartbeat, and a failure of it changes nothing", async () => {
    const { database, lastSeen } = await afterKill();
    const outage = await openPause(database, "outage", ago(5));
    const before = await stateOf(database);
    vi.mocked(recordWorkerStop).mockRejectedValue(new Error("no"));

    const worker = runInProcess({ databaseUrl: database.appUrl });
    await worker.reached(TAKEOVER_MS);
    worker.advance(TAKEOVER_MS);
    await worker.ended;
    expect(worker.exit.mock.calls).toEqual([[1]]);
    expect(vi.mocked(recordWorkerStop).mock.calls).toEqual([[expect.anything(), lastSeen]]);
    expect(await outage()).toBeNull();
    expect(await stateOf(database)).toEqual(before);
  });

  test("hears that there was no heartbeat, and is not called for later ones", async () => {
    const database = await activeInstance();
    await takeOver(database.app);
    await beat(database.app);
    expect(vi.mocked(recordWorkerStop).mock.calls).toEqual([[expect.anything(), undefined]]);
  });
});

test("nothing is written while the instance is unconfigured", async () => {
  const database = await postgres.createDatabase();
  const worker = await working(database);
  expect(await stateOf(database)).toBeUndefined();
  await worker.reached(INTERVAL_MS);
  worker.advance(INTERVAL_MS);
  // It waits again, so the heartbeat between the two waits is over.
  await worker.reached(INTERVAL_MS);
  expect(await stateOf(database)).toBeUndefined();
  expect(recordWorkerStop).not.toHaveBeenCalled();

  // It begins once the owner has signed in, without a restart and without a stop.
  await database.owner.update(instanceState).set({ status: "onboarding" });
  worker.advance(INTERVAL_MS);
  await vi.waitFor(async () => expect(await stateOf(database)).toBeDefined());
  expect(recordWorkerStop).not.toHaveBeenCalled();
});

describe("a deletion of all data", () => {
  const WRITERS = [
    ["the first heartbeat", takeOver],
    ["a heartbeat", beat],
  ] as const;

  test.each(WRITERS)("%s that waits for a deletion writes nothing", async (_name, write) => {
    const { database } = await afterKill();
    await openPause(database, "outage", ago(5));
    const { writer, tablesWithRows } = await deletionFirst(database, () => write(database.app));
    expect(writer).toEqual({
      status: "fulfilled",
      value: { outcome: "refused", reason: "unconfigured" },
    });
    expect(tablesWithRows).toEqual([]);
    expect(recordWorkerStop).not.toHaveBeenCalled();
  });

  test.each(WRITERS)("%s that comes first is deleted", async (_name, write) => {
    const { database } = await afterKill();
    await openPause(database, "outage", ago(5));
    const { writer, tablesWithRows } = await writerFirst(database, workerState, () =>
      write(database.app),
    );
    expect(writer).toMatchObject({ status: "fulfilled", value: { outcome: "written" } });
    expect(tablesWithRows).toEqual([]);
  });
});

test("a heartbeat that fails is reported, and the next one is written", async () => {
  const database = await activeInstance();
  const heartbeat = await heartbeatOf(database);
  const before = await stateOf(database);
  await database.owner.execute(sql`alter table worker_state rename to hidden`);
  heartbeat.advance(INTERVAL_MS);
  await vi.waitFor(() => expect(heartbeat.lines.join()).toContain(FAILED));
  await heartbeat.reached(INTERVAL_MS);
  await database.owner.execute(sql`alter table hidden rename to worker_state`);

  heartbeat.advance(INTERVAL_MS);
  await vi.waitFor(async () => expect(await stateOf(database)).not.toEqual(before));
  expect(heartbeat.lines).toHaveLength(1);
  await heartbeat.stop();
});

describe("the stop", () => {
  test("ends at once between two heartbeats, and no more is written", async () => {
    const database = await activeInstance();
    const heartbeat = await heartbeatOf(database);
    await heartbeat.stop();
    const before = await stateOf(database);
    heartbeat.advance(INTERVAL_MS);
    await beatIsOver(database);
    expect(await stateOf(database)).toEqual(before);
    expect(heartbeat.lines).toEqual([]);
  });

  test("waits for a heartbeat that is being written", async () => {
    const database = await activeInstance();
    const heartbeat = await heartbeatOf(database);
    const before = await stateOf(database);
    const stopped = await whileLocked(database, async (holder) => {
      heartbeat.advance(INTERVAL_MS);
      await waitBehind(database.owner, holder, never(), "wait");
      const stopping = track(heartbeat.stop());
      await heartbeat.reached(STOP_LIMIT_MS);
      expect(stopping.hasEnded()).toBe(false);
      return stopping;
    });
    expect((await stopped.settled).status).toBe("fulfilled");
    expect(await stateOf(database)).not.toEqual(before);
    expect(heartbeat.lines).toEqual([]);
  });

  test("waits no longer than 2 seconds", async () => {
    const database = await activeInstance();
    const heartbeat = await heartbeatOf(database);
    await whileLocked(database, async (holder) => {
      heartbeat.advance(INTERVAL_MS);
      await waitBehind(database.owner, holder, never(), "wait");
      const stopping = heartbeat.stop();
      await heartbeat.reached(STOP_LIMIT_MS);
      heartbeat.advance(STOP_LIMIT_MS);
      await stopping;
    });
  });

  /** A write that had begun would hold a connection of the pool. */
  const beatIsOver = ({ app }: TestDatabase) =>
    vi.waitUntil(() => app.$client.idleCount === app.$client.totalCount);
});
