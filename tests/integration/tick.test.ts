import { asc, eq, sql } from "drizzle-orm";
import { pgSchema, uuid } from "drizzle-orm/pg-core";
import { beforeEach, describe, expect, test, vi } from "vitest";
import { changeSyncInterval } from "@/features/sync/application";
import { readWaitingItems, type WaitingItem } from "@/features/sync/application/waiting-items";
import type * as WaitingItems from "@/features/sync/application/waiting-items";
import { nextAttempt } from "@/features/sync/domain/retry";
import { nextSlot, syncPeriodMs } from "@/features/sync/domain/slots";
import { recordFreshnessCheck } from "@/features/usage/application";
import type * as RecordFreshness from "@/features/usage/application/ports/record-freshness";
import { InstanceStateMissingError, writeWithLock } from "@/platform/db/instance-lock";
import {
  apps,
  githubConnection,
  instanceState,
  rateLimitState,
  usageEvents,
} from "@/platform/db/schema";
import type { Jobs } from "@/platform/jobs";
import {
  backendOf,
  deletionFirst,
  track,
  waitBehind,
  writerFirst,
} from "@/tests/support/deletion-race";
import type { WorkerContext } from "@/worker/context";
import { tick } from "@/worker/handlers/tick";
import { startWorld } from "./support/github";
import { activeInstance, jobRows, LOCK, start, startRaw, UNTIL } from "./support/jobs";
import { setupPostgres, type TestDatabase } from "./support/postgres";
import { insertApp, present } from "./support/schema";

vi.mock("@/features/sync/application/waiting-items", async (importOriginal) => {
  const original = await importOriginal<typeof WaitingItems>();
  return { ...original, readWaitingItems: vi.fn(original.readWaitingItems) };
});
vi.mock("@/features/usage/application/ports/record-freshness", async (importOriginal) => {
  const original = await importOriginal<typeof RecordFreshness>();
  return { recordFreshnessCheck: vi.fn(original.recordFreshnessCheck) };
});

const MINUTE = 60_000;
const LIMIT = 5_000;
/** Two minutes of the scheduled share of that limit, for 15 syncs of 4 requests. */
const FULL_BUCKET = 60;
const APPS_OF_FULL_BUCKET = 15;
/** All but the cap of the webhook sync is used, so only scheduled tokens are left. */
const NO_SHARED_ROOM = { used: LIMIT * 0.47 } as const;
const SCHEDULED = "app-sync-scheduled";
const SHARED = "app-sync";

const postgres = setupPostgres();
const jobTable = pgSchema("pgboss").table("job", { id: uuid() });

type AppRow = typeof apps.$inferSelect;
type LimitRow = typeof rateLimitState.$inferInsert;

const inMinutes = (minutes: number) => new Date(Date.now() + minutes * MINUTE);
/** The `sync_slot` of an app whose slot comes in so many minutes, and every period before and after. */
const slotIn = (minutes: number, intervalMinutes = 15) => {
  const period = syncPeriodMs(intervalMinutes);
  return (inMinutes(minutes).getTime() % period) / period;
};
const range = (length: number) => Array.from({ length }, (_, index) => index);

/** A healthy app that was synced 12 minutes ago, and one that failed. */
const healthy = (more: Partial<AppRow> = {}) => ({
  nextSyncAt: inMinutes(-0.1),
  lastAttemptAt: inMinutes(-12),
  lastSyncedAt: inMinutes(-12),
  syncSlot: slotIn(-0.1),
  ...more,
});
const failing = (consecutiveFailures: number, more: Partial<AppRow> = {}) =>
  healthy({
    consecutiveFailures,
    lastAttemptAt: inMinutes(-2),
    lastSyncedAt: inMinutes(-180),
    syncSlot: slotIn(5),
    ...more,
  });

async function setUp(limits: Partial<LimitRow> = {}) {
  const database = await activeInstance(postgres);
  const { app, owner } = database;
  await owner.insert(githubConnection).values({ installationId: 1, status: "connected" });
  const setLimits = (row: Partial<LimitRow>) => {
    const values = {
      resource: "rest" as const,
      limit: LIMIT,
      used: 0,
      scheduledTokens: FULL_BUCKET,
      resetAt: inMinutes(60),
      refilledAt: new Date(),
      ...row,
    };
    const target = rateLimitState.resource;
    return owner.insert(rateLimitState).values(values).onConflictDoUpdate({ target, set: values });
  };
  await setLimits(limits);
  const { jobs } = await start(database, "web");
  const finished = vi.fn();
  const send = vi.fn<Jobs["send"]>((...sent) => jobs.send(...sent));
  const context = {
    database: app,
    jobs: { send },
    ticks: { finished },
  } as unknown as WorkerContext;
  const { run } = tick(context);
  const { signal } = new AbortController();
  const appOf = async (id: string) =>
    present((await app.select().from(apps).where(eq(apps.id, id)))[0]);

  return {
    database,
    send,
    finished,
    setLimits,
    tick: (write = writeWithLock) => run(null, { jobId: "", signal, write }),
    /** The IDs of the apps with a job in the queue. */
    queued: async (queue: string) =>
      (await jobRows(app, queue)).map(({ data }) => (data as { appId: string }).appId).toSorted(),
    /** The same in the order in which a worker takes them. Afterwards they are taken. */
    taken: async (queue: string) => {
      const boss = await startRaw(database);
      const taken: string[] = [];
      for (;;) {
        const [job] = await boss.fetch<{ appId: string }>(queue);
        if (!job) return taken;
        taken.push(job.data.appId);
        await boss.complete(queue, job.id);
      }
    },
    insert: (values: Partial<AppRow>) => insertApp(database, values),
    set: (id: string, values: Partial<AppRow>) =>
      app.update(apps).set(values).where(eq(apps.id, id)),
    appOf,
    waitOf: async (id: string) => ((await appOf(id)).nextSyncAt.getTime() - Date.now()) / MINUTE,
    events: async () =>
      (await app.select().from(usageEvents).orderBy(asc(usageEvents.occurredAt)))
        .filter(({ event }) => event === "rate_limit_sampled")
        .map(({ fields }) => fields),
    changeInterval: (minutes: 5 | 10 | 15) => changeInterval(database, minutes),
  };
}

type TestWorld = Awaited<ReturnType<typeof setUp>>;

/** As `PATCH /v1/settings` does it (T-103). */
const changeInterval = ({ app }: TestDatabase, minutes: 5 | 10 | 15) =>
  writeWithLock(app, { ...LOCK, lock: "no key update" }, async (transaction) => {
    await transaction.update(instanceState).set({ syncIntervalMinutes: minutes });
    return changeSyncInterval(transaction, { minutes });
  });

beforeEach(() => {
  vi.mocked(recordFreshnessCheck).mockClear();
  vi.mocked(readWaitingItems).mockClear();
});

describe("scheduled syncs", () => {
  test("an app that is due reaches the queue app-sync-scheduled", async () => {
    const world = await setUp();
    const due = await world.insert(healthy());
    await world.insert(healthy({ nextSyncAt: inMinutes(3) }));
    await world.insert(healthy({ visibility: "hidden", hiddenAt: new Date() }));
    await world.tick();
    expect(await world.queued(SCHEDULED)).toEqual([due]);
    expect(await world.queued(SHARED)).toEqual([]);
    expect(world.finished).toHaveBeenCalledTimes(1);
  });

  test("the app whose last attempt started longest ago goes first", async () => {
    const world = await setUp();
    // The times of the last success and of the slot say the opposite.
    const minutes = [13, 17, 12, 19, 14, 16, 18, 15, 11, 20];
    const ids: Record<number, string> = {};
    for (const minute of minutes) {
      ids[minute] = await world.insert(
        healthy({
          lastAttemptAt: inMinutes(-minute),
          lastSyncedAt: inMinutes(-100 + minute),
          nextSyncAt: inMinutes(-10 + minute / 10 - 1),
        }),
      );
    }
    await world.tick();
    const expected = minutes.toSorted((a, b) => b - a).map((minute) => ids[minute]);
    expect(await world.taken(SCHEDULED)).toEqual(expected);
  });

  test("an app without last_attempt_at goes first", async () => {
    const world = await setUp({ scheduledTokens: 4 });
    await world.insert(healthy({ lastAttemptAt: inMinutes(-600) }));
    const fresh = await world.insert(healthy({ lastAttemptAt: null, lastSyncedAt: null }));
    await world.insert(healthy({ lastAttemptAt: inMinutes(-900) }));
    await world.tick();
    expect(await world.queued(SCHEDULED)).toEqual([fresh]);
  });

  test("no more apps are queued than the released tokens can pay for", async () => {
    const world = await setUp({ scheduledTokens: 11 });
    for (const minute of range(5))
      await world.insert(healthy({ lastAttemptAt: inMinutes(-20 + minute) }));
    await world.tick();
    expect(await world.queued(SCHEDULED)).toHaveLength(2);
  });

  test("tokens that were released since the last request count", async () => {
    // 5,000 an hour give 30 scheduled tokens a minute.
    const world = await setUp({ scheduledTokens: 0, refilledAt: inMinutes(-1) });
    for (let left = 12; left > 0; left--) await world.insert(healthy());
    await world.tick();
    expect(await world.queued(SCHEDULED)).toHaveLength(7);
  });

  test("without any room under the 50% an app stays due", async () => {
    const world = await setUp({ used: LIMIT / 2 - 3 });
    const id = await world.insert(healthy());
    const before = await world.appOf(id);
    await world.tick();
    expect(await world.queued(SCHEDULED)).toEqual([]);
    expect(await world.appOf(id)).toEqual(before);
  });

  test("before the first request to GitHub nothing is queued", async () => {
    const world = await setUp();
    await world.database.owner.delete(rateLimitState);
    await world.insert(healthy());
    await world.tick();
    expect(await world.queued(SCHEDULED)).toEqual([]);
    expect(await world.events()).toEqual([]);
    expect(world.finished).toHaveBeenCalledTimes(1);
  });

  test("a sync without room leaves last_attempt_at, and the app keeps its place in the order", async () => {
    const world = await setUp({ scheduledTokens: 8 });
    const ids = [
      await world.insert(healthy({ lastAttemptAt: inMinutes(-30) })),
      await world.insert(healthy({ lastAttemptAt: inMinutes(-20) })),
      await world.insert(healthy({ lastAttemptAt: inMinutes(-10) })),
    ];
    const [first, second, third] = ids as [string, string, string];
    await world.tick();
    expect(await world.taken(SCHEDULED)).toEqual([first, second]);

    // The first one found no room, so it waits for its slot (T-046). The second one was synced.
    const now = new Date();
    const before = await world.appOf(first);
    const slot = { syncSlot: before.syncSlot, intervalMinutes: 15 };
    const end = nextAttempt({
      consecutiveFailures: 0,
      end: { kind: "no_room" },
      endedAt: now,
      nextSlot: nextSlot({ ...slot, startedAt: now, endedAt: now }),
    });
    await world.set(first, present(end));
    expect((await world.appOf(first)).lastAttemptAt).toEqual(before.lastAttemptAt);
    await world.set(second, { lastAttemptAt: now, nextSyncAt: inMinutes(11) });
    await world.setLimits({ scheduledTokens: 4 });
    await world.tick();
    expect(await world.taken(SCHEDULED)).toEqual([third]);

    // At its slot it is before the others again.
    await world.set(first, { nextSyncAt: inMinutes(-0.1) });
    await world.set(second, { nextSyncAt: inMinutes(-0.2) });
    await world.setLimits({ scheduledTokens: 4 });
    await world.tick();
    expect(await world.taken(SCHEDULED)).toEqual([first]);
  });

  test("200 apps that are due together go in the order of their last attempt", async () => {
    // 12,500 an hour: 75 scheduled tokens a minute, and 150 in the bucket.
    const world = await setUp({ limit: 12_500, scheduledTokens: 150 });
    const rows = range(200).map((index) => ({ minute: 200 - ((index * 77) % 200) }));
    const ids: string[] = [];
    for (const { minute } of rows) {
      ids[200 - minute] = await world.insert(healthy({ lastAttemptAt: inMinutes(-minute) }));
    }
    const seen: string[] = [];
    for (const round of range(11)) {
      await world.tick();
      const taken = await world.taken(SCHEDULED);
      expect(taken).toHaveLength(round === 0 ? 37 : Math.min(18, 200 - seen.length));
      seen.push(...taken);
      for (const id of taken) await world.set(id, { nextSyncAt: inMinutes(10) });
      await world.setLimits({ limit: 12_500, scheduledTokens: 0, refilledAt: inMinutes(-1) });
    }
    expect(seen).toEqual(ids);
  });
});

describe("apps that failed", () => {
  test("attempts after failures 1 to 4 run in app-sync and take no scheduled token", async () => {
    const world = await setUp();
    const failed = [];
    for (const failures of [1, 2, 3, 4]) failed.push(await world.insert(failing(failures)));
    const fifth = await world.insert(failing(5));
    const others = [];
    for (let left = APPS_OF_FULL_BUCKET - 1; left > 0; left--)
      others.push(await world.insert(healthy()));
    await world.tick();
    expect(await world.queued(SHARED)).toEqual(failed.toSorted());
    // The tokens are enough for all the others, so the failed ones took none.
    expect(await world.queued(SCHEDULED)).toEqual([fifth, ...others].toSorted());
    const priorities = (await jobRows(world.database.app, SHARED)).map(({ priority }) => priority);
    // The one of a webhook sync.
    expect(new Set(priorities)).toEqual(new Set([5]));
  });

  test("without room in the shared budget the app waits for its slot", async () => {
    const world = await setUp(NO_SHARED_ROOM);
    const id = await world.insert(failing(2, { syncSlot: slotIn(5) }));
    const before = await world.appOf(id);
    await world.tick();
    expect(await world.queued(SHARED)).toEqual([]);
    expect(await world.queued(SCHEDULED)).toEqual([]);
    expect(await world.waitOf(id)).toBeCloseTo(5, 0);
    const after = await world.appOf(id);
    expect(after).toEqual({ ...before, nextSyncAt: after.nextSyncAt });
  });

  test("an app after failure 1 to 4 that finds no room before its slot waits for the slot", async () => {
    const world = await setUp(NO_SHARED_ROOM);
    const ids = [];
    for (const failures of [1, 2, 3, 4]) {
      ids.push(await world.insert(failing(failures, { syncSlot: slotIn(failures * 2) })));
    }
    await world.tick();
    // The next ticks find room again, but none of them is due.
    await world.setLimits({ used: 0 });
    await world.tick();
    for (const [index, id] of ids.entries()) {
      expect(await world.waitOf(id)).toBeCloseTo((index + 1) * 2, 0);
    }
    expect(await world.queued(SHARED)).toEqual([]);
    expect(await world.queued(SCHEDULED)).toEqual([]);
  });

  test("an app after failure 1 to 4 that finds no room goes to app-sync-scheduled at its slot, and not to app-sync", async () => {
    const world = await setUp(NO_SHARED_ROOM);
    const id = await world.insert(failing(3));
    await world.tick();
    const { nextSyncAt } = await world.appOf(id);
    // Five minutes later: every time of the app is that much longer ago.
    const back = (date: Date) => new Date(date.getTime() - 5.5 * MINUTE);
    await world.set(id, { nextSyncAt: back(nextSyncAt), syncSlot: slotIn(-0.5) });
    await world.tick();
    expect(await world.queued(SCHEDULED)).toEqual([id]);
    expect(await world.queued(SHARED)).toEqual([]);
  });

  test("an app without room that is due at its slot goes to app-sync-scheduled", async () => {
    const world = await setUp(NO_SHARED_ROOM);
    // The slot has come since the time after the failure, because the tick is late.
    const id = await world.insert(failing(1, { nextSyncAt: inMinutes(-3), syncSlot: slotIn(-1) }));
    const before = await world.appOf(id);
    await world.tick();
    expect(await world.queued(SCHEDULED)).toEqual([id]);
    expect(await world.queued(SHARED)).toEqual([]);
    expect(await world.appOf(id)).toEqual(before);
  });

  test("at its slot and with room it runs in app-sync", async () => {
    const world = await setUp();
    const id = await world.insert(failing(4, { syncSlot: slotIn(-0.05) }));
    await world.tick();
    expect(await world.queued(SHARED)).toEqual([id]);
    expect(await world.queued(SCHEDULED)).toEqual([]);
  });

  test("the shared budget is not promised twice", async () => {
    // Room for 3 syncs of 4 requests beside the 60 tokens and the share of the last minute, which is 30.
    const world = await setUp({ used: LIMIT * 0.47 - 90 - 12, resetAt: inMinutes(1) });
    for (let left = 5; left > 0; left--) await world.insert(failing(1));
    await world.tick();
    expect(await world.queued(SHARED)).toHaveLength(3);
  });

  test("20 failing apps with old data do not go before a healthy app that is due", async () => {
    const world = await setUp({ scheduledTokens: 4 });
    for (const minute of range(20)) {
      await world.insert(failing(5 + minute, { lastAttemptAt: inMinutes(-5) }));
    }
    const id = await world.insert(healthy({ lastAttemptAt: inMinutes(-11) }));
    await world.tick();
    expect(await world.queued(SCHEDULED)).toEqual([id]);
  });

  test("a result that is stored meanwhile is not overwritten", async () => {
    const world = await setUp(NO_SHARED_ROOM);
    const { app, owner } = world.database;
    const [first, second] = [await world.insert(failing(1)), await world.insert(failing(1))];
    const next = inMinutes(11);
    const running = await app.transaction(async (transaction) => {
      await transaction.update(apps).set({ nextSyncAt: next }).where(eq(apps.id, first));
      const started = track(world.tick());
      await waitBehind(owner, await backendOf(transaction), started, "wait for the result");
      return started;
    });
    expect((await running.settled).status).toBe("fulfilled");
    expect((await world.appOf(first)).nextSyncAt).toEqual(next);
    expect(await world.waitOf(second)).toBeCloseTo(5, 0);
  });
});

describe("items that wait", () => {
  test("they run in app-sync with their priority, once per app", async () => {
    const world = await setUp();
    const both = await world.insert(failing(1));
    const [manual, imported] = [
      await world.insert(healthy({ nextSyncAt: inMinutes(5) })),
      await world.insert(healthy({ nextSyncAt: inMinutes(5) })),
    ];
    vi.mocked(readWaitingItems).mockResolvedValueOnce([
      { appId: imported, priority: "import" },
      { appId: both, priority: "manual" },
      { appId: manual, priority: "manual" },
    ]);
    await world.tick();
    const rows = await jobRows(world.database.app, SHARED);
    const priorities = Object.fromEntries(
      rows.map(({ data, priority }) => [(data as { appId: string }).appId, priority]),
    );
    expect(rows).toHaveLength(3);
    expect(priorities).toEqual({ [both]: 10, [manual]: 10, [imported]: 3 });
  });

  test("an app that is in both pays only once", async () => {
    // Room for one webhook sync, and after it for one manual sync.
    const world = await setUp({ limit: 200, scheduledTokens: 2, used: 86, resetAt: inMinutes(1) });
    const both = await world.insert(failing(1));
    const [first, second] = [
      await world.insert(healthy({ nextSyncAt: inMinutes(5) })),
      await world.insert(healthy({ nextSyncAt: inMinutes(5) })),
    ];
    const items = [both, first, second].map((appId) => ({ appId, priority: "manual" as const }));
    vi.mocked(readWaitingItems).mockResolvedValueOnce(items);
    await world.tick();
    expect(await world.queued(SHARED)).toEqual([both, first].toSorted());
  });

  test("all jobs of app-sync are sent in the order of the app IDs", async () => {
    const world = await setUp();
    const ids = [];
    for (let left = 8; left > 0; left--) ids.push(await world.insert(failing(1)));
    const items = [];
    for (let left = 8; left > 0; left--) {
      const appId = await world.insert(healthy({ nextSyncAt: inMinutes(5) }));
      items.push({ appId, priority: "import" as const });
    }
    vi.mocked(readWaitingItems).mockResolvedValueOnce(items);
    await world.tick();
    const sent = world.send.mock.calls.map(([, , payload]) => (payload as { appId: string }).appId);
    expect(sent).toEqual([...ids, ...items.map(({ appId }) => appId)].toSorted());
  });

  test("without room they go on waiting", async () => {
    const world = await setUp({ used: LIMIT / 2 });
    const appId = await world.insert(healthy({ nextSyncAt: inMinutes(5) }));
    const items: readonly WaitingItem[] = [{ appId, priority: "import" }];
    vi.mocked(readWaitingItems).mockResolvedValueOnce(items);
    await world.tick();
    expect(await world.queued(SHARED)).toEqual([]);
  });
});

test("no sync is queued while the connection has too many permissions", async () => {
  const world = await setUp();
  const { owner } = world.database;
  const id = await world.insert(healthy());
  const failed = await world.insert(failing(1));
  const setStatus = (status: "excess_permissions" | "connected") =>
    owner.update(githubConnection).set({ status });
  const rows = () => world.database.app.select().from(apps).orderBy(asc(apps.id));
  const before = await rows();

  await setStatus("excess_permissions");
  await world.tick();
  expect([await world.queued(SCHEDULED), await world.queued(SHARED)]).toEqual([[], []]);
  expect(await rows()).toEqual(before);
  expect(readWaitingItems).not.toHaveBeenCalled();
  // The worker is not broken, and the data gets older.
  expect(world.finished).toHaveBeenCalledTimes(1);
  expect(recordFreshnessCheck).toHaveBeenCalledTimes(1);

  await setStatus("connected");
  await world.tick();
  expect(await world.queued(SCHEDULED)).toEqual([id]);
  expect(await world.queued(SHARED)).toEqual([failed]);
});

describe("what each tick records", () => {
  test("each tick with new limit numbers stores rate_limit_sampled", async () => {
    const world = await setUp({ used: 1_200 });
    await world.tick();
    expect(await world.events()).toEqual([{ resource: "rest", remaining: 3_800, limit: LIMIT }]);
    // The same numbers are not stored again.
    await world.tick();
    expect(await world.events()).toHaveLength(1);

    await world.setLimits({ used: 1_300 });
    await world.setLimits({ resource: "graphql", limit: 6_000, used: 7_000 });
    await world.tick();
    expect((await world.events()).slice(1)).toEqual(
      expect.arrayContaining([
        { resource: "rest", remaining: 3_700, limit: LIMIT },
        { resource: "graphql", remaining: 0, limit: 6_000 },
      ]),
    );
    await world.setLimits({ used: 1_300, limit: 5_050 });
    await world.tick();
    expect((await world.events()).slice(3)).toEqual([
      { resource: "rest", remaining: 3_750, limit: 5_050 },
    ]);
  });

  test.each([inMinutes(-1), null])(
    "an hour that has ended leaves all requests (%s)",
    async (resetAt) => {
      const world = await setUp({ used: 2_000, resetAt });
      await world.tick();
      expect(await world.events()).toEqual([{ resource: "rest", remaining: LIMIT, limit: LIMIT }]);
    },
  );

  test("a sample that could not be stored is stored by the next tick", async () => {
    const world = await setUp({ used: 10 });
    const { owner } = world.database;
    await owner.execute(sql`alter table usage_events rename to elsewhere`);
    await world.tick();
    await owner.execute(sql`alter table elsewhere rename to usage_events`);
    expect(await world.events()).toEqual([]);
    await world.tick();
    expect(await world.events()).toHaveLength(1);
  });

  test("the freshness port is called once per tick", async () => {
    const world = await setUp();
    const before = Date.now();
    await world.tick();
    expect(recordFreshnessCheck).toHaveBeenCalledTimes(1);
    const [input] = present(vi.mocked(recordFreshnessCheck).mock.calls[0]);
    expect(Math.abs(input.now.getTime() - before)).toBeLessThan(MINUTE);
    await world.tick();
    expect(recordFreshnessCheck).toHaveBeenCalledTimes(2);
  });
});

test("while the instance is unconfigured, the tick only says that it has finished", async () => {
  const world = await setUp();
  await world.insert(healthy());
  await world.database.owner.update(instanceState).set({ status: "unconfigured" });
  await world.tick();
  expect(await world.queued(SCHEDULED)).toEqual([]);
  expect(await world.events()).toEqual([]);
  expect(recordFreshnessCheck).not.toHaveBeenCalled();
  expect(world.finished).toHaveBeenCalledTimes(1);
});

test("a tick that fails does not say that it has finished", async () => {
  const world = await setUp();
  await world.insert(healthy());
  await world.database.owner.execute(sql`alter table rate_limit_state rename to elsewhere`);
  await expect(world.tick()).rejects.toThrow();
  expect(world.finished).not.toHaveBeenCalled();
});

test("a tick that finds no settings of the instance fails", async () => {
  const { tick: run, database } = await setUp();
  const write: typeof writeWithLock = async (...args) => {
    await database.owner.delete(instanceState);
    const [app, , work] = args;
    const state = { status: "active", dataGeneration: 1 } as const;
    await app.transaction((transaction) => work(transaction as Parameters<typeof work>[0], state));
    throw new Error("It did not fail");
  };
  await expect(run(write)).rejects.toThrow(InstanceStateMissingError);
});

describe("ticks at unusual times", () => {
  test("a second tick queues nothing twice", async () => {
    const world = await setUp();
    const ids = [await world.insert(healthy()), await world.insert(healthy())];
    const failed = await world.insert(failing(1));
    await Promise.all([world.tick(), world.tick()]);
    await world.tick();
    expect(await world.queued(SCHEDULED)).toEqual(ids.toSorted());
    expect(await world.queued(SHARED)).toEqual([failed]);
  });

  test("a tick that comes an hour late queues every app once, the oldest first", async () => {
    const world = await setUp();
    const [second, first, third] = [
      await world.insert(healthy({ nextSyncAt: inMinutes(-60), lastAttemptAt: inMinutes(-70) })),
      await world.insert(healthy({ nextSyncAt: inMinutes(-50), lastAttemptAt: inMinutes(-72) })),
      await world.insert(healthy({ nextSyncAt: inMinutes(-55), lastAttemptAt: inMinutes(-65) })),
    ];
    await world.tick();
    expect(await world.taken(SCHEDULED)).toEqual([first, second, third]);
  });

  test("after the clock was set back, no app waits until it is there again", async () => {
    // By 5 hours: every stored time is in the future.
    const world = await setUp({ refilledAt: inMinutes(300), resetAt: inMinutes(350) });
    const times = { lastAttemptAt: inMinutes(299), lastSyncedAt: inMinutes(299) };
    const id = await world.insert(healthy({ nextSyncAt: inMinutes(311), ...times }));
    const failed = await world.insert(failing(1, { nextSyncAt: inMinutes(301), ...times }));
    await world.tick();
    expect(await world.queued(SCHEDULED)).toEqual([id]);
    expect(await world.queued(SHARED)).toEqual([failed]);
  });
});

describe("a pause", () => {
  test("the tick runs at once when the breaker closes", { timeout: 120_000 }, async () => {
    const world = await startWorld(postgres);
    const { app } = world.database;
    try {
      const { jobs } = await start(world.database);
      const finished = vi.fn();
      const context = { database: app, jobs, ticks: { finished } } as unknown as WorkerContext;
      await jobs.work(tick(context));
      world.jobs.send.mockImplementation((...sent) => jobs.send(...sent));
      await world.open();
      expect(finished).not.toHaveBeenCalled();

      // The apps are between two slots, and their syncs were ended by the pause, so they are still due.
      world.control.clearFaults();
      await world.lastTest();
      await vi.waitFor(() => expect(finished).toHaveBeenCalledTimes(1), UNTIL);
      const queued = (await jobRows(app, SCHEDULED)).map(({ data }) => data);
      const expected = world.apps.map(({ id }) => ({ appId: id }));
      expect(queued).toHaveLength(expected.length);
      expect(queued).toEqual(expect.arrayContaining(expected));
    } finally {
      await world.close();
    }
  });

  test("an app that a pause has kept due does not wait for the slot after it", async () => {
    const world = await setUp();
    // Its slot was 4 minutes ago, and the next one is in 8.
    const id = await world.insert(healthy({ nextSyncAt: inMinutes(-4), syncSlot: slotIn(-4) }));
    await world.tick();
    expect(await world.queued(SCHEDULED)).toEqual([id]);
  });
});

describe("a change of the interval", () => {
  test("all due times change, also those of hidden apps, and no other column", async () => {
    const world = await setUp();
    const app = { lastAttemptAt: inMinutes(-1), nextSyncAt: inMinutes(11) };
    const ids = [
      await world.insert(healthy({ ...app, syncSlot: slotIn(2, 5) })),
      await world.insert(healthy({ ...app, syncSlot: slotIn(3.9, 5) })),
      await world.insert(
        healthy({ ...app, syncSlot: slotIn(1, 5), visibility: "hidden", hiddenAt: new Date() }),
      ),
      // Never attempted, only synced by an older version.
      await world.insert(
        healthy({
          ...app,
          lastAttemptAt: null,
          lastSyncedAt: inMinutes(-2),
          syncSlot: slotIn(3, 5),
        }),
      ),
    ];
    const before = await Promise.all(ids.map(world.appOf));
    expect(await world.changeInterval(5)).toEqual({ outcome: "written", value: 4 });
    const waits = await Promise.all(ids.map(world.waitOf));
    // The second one: never later than one period of 4 minutes after its last start.
    for (const [index, wait] of [2, 3, 1, 2].entries()) expect(waits[index]).toBeCloseTo(wait, 0);
    const after = await Promise.all(ids.map(world.appOf));
    expect(after).toEqual(
      before.map((row, index) => ({ ...row, nextSyncAt: after[index]?.nextSyncAt })),
    );
    // The same again changes nothing.
    expect(await world.changeInterval(5)).toEqual({ outcome: "written", value: 0 });
  });

  test("the next slot is never later than one period after the sync started", async () => {
    const world = await setUp();
    // A manual sync that started 2 minutes ago still runs while the interval changes from 15 to 5.
    const startedAt = inMinutes(-2);
    const id = await world.insert(healthy({ nextSyncAt: inMinutes(11), syncSlot: slotIn(3.8, 5) }));
    await world.changeInterval(5);
    expect(await world.waitOf(id)).toBeCloseTo(3.8, 1);

    // Its result (T-157) uses the new interval, and the slot would come later than a period after the start.
    const { syncSlot } = await world.appOf(id);
    const next = nextSlot({ syncSlot, intervalMinutes: 5, startedAt, endedAt: new Date() });
    expect(next.getTime() - startedAt.getTime()).toBe(syncPeriodMs(5));
    await world.set(id, { lastAttemptAt: startedAt, nextSyncAt: next });
    await world.tick();
    expect(await world.queued(SCHEDULED)).toEqual([]);
    await world.set(id, { nextSyncAt: new Date(next.getTime() - 2 * MINUTE) });
    await world.tick();
    expect(await world.queued(SCHEDULED)).toEqual([id]);
  });

  test("a tick that has read the old interval changes no due time", async () => {
    const world = await setUp(NO_SHARED_ROOM);
    const { app, owner } = world.database;
    const id = await world.insert(failing(1));
    const { nextSyncAt } = await world.appOf(id);
    const running = await app.transaction(async (transaction) => {
      await transaction.select().from(apps).where(eq(apps.id, id)).for("no key update");
      const started = track(world.tick());
      await waitBehind(owner, await backendOf(transaction), started, "wait for the change");
      await transaction.update(instanceState).set({ syncIntervalMinutes: 5 });
      return started;
    });
    expect((await running.settled).status).toBe("fulfilled");
    expect((await world.appOf(id)).nextSyncAt).toEqual(nextSyncAt);
  });

  test.each([
    ["tick", (world: TestWorld) => world.tick()],
    ["change", (world: TestWorld) => world.changeInterval(5)],
  ])("the %s locks the apps in the order of their IDs", async (_name, work) => {
    const world = await setUp(NO_SHARED_ROOM);
    const { owner } = world.database;
    const ids: string[] = [];
    for (let left = 20; left > 0; left--) ids.push(await world.insert(failing(1)));
    ids.sort();
    const { running, free } = await owner.transaction(async (barrier) => {
      const held = eq(apps.id, present(ids[10]));
      await barrier.select().from(apps).where(held).for("no key update");
      const started = track(work(world) as Promise<unknown>);
      await waitBehind(owner, await backendOf(barrier), started, "wait for the app");
      const rows = await owner.transaction((other) =>
        other.select().from(apps).for("no key update", { skipLocked: true }),
      );
      return { running: started, free: rows.map(({ id }) => id) };
    });
    expect((await running.settled).status).toBe("fulfilled");
    expect(free.toSorted()).toEqual(ids.slice(11));
  });

  test("a tick and a change of the interval at the same time do not deadlock", async () => {
    const world = await setUp(NO_SHARED_ROOM);
    const { app, owner } = world.database;
    for (let left = 20; left > 0; left--) await world.insert(failing(1));

    // The tick has the rows of the apps, and the change waits for them.
    const [ticking, changing] = await owner.transaction(async (barrier) => {
      await barrier.execute(sql`lock table ${apps} in share mode`);
      const running = track(world.tick());
      const pid = await waitBehind(owner, await backendOf(barrier), running, "write to the apps");
      const change = track(changeInterval(world.database, 5));
      await waitBehind(owner, pid, change, "wait for the tick");
      return [running, change] as const;
    });
    expect((await ticking.settled).status).toBe("fulfilled");
    expect(await changing.settled).toMatchObject({ value: { outcome: "written" } });

    // And many times without an order.
    for (const round of range(15)) {
      await app.update(apps).set({ nextSyncAt: inMinutes(-0.1), syncSlot: slotIn(2) });
      const minutes = round % 2 === 0 ? 15 : 10;
      const ends = await Promise.allSettled([
        world.tick(),
        changeInterval(world.database, minutes),
        world.tick(),
        changeInterval(world.database, 5),
      ]);
      expect(ends.map(({ status }) => status)).toEqual(range(4).map(() => "fulfilled"));
    }
  });
});

describe('"Delete all data" during a tick', () => {
  test("a tick that waits for the deletion writes nothing", async () => {
    const world = await setUp(NO_SHARED_ROOM);
    await world.insert(healthy());
    await world.insert(failing(1));
    const { writer, tablesWithRows } = await deletionFirst(world.database, world.tick);
    expect(writer.status).toBe("fulfilled");
    expect(tablesWithRows).toEqual([]);
    expect(recordFreshnessCheck).not.toHaveBeenCalled();
    expect(world.finished).toHaveBeenCalledTimes(1);
  });

  test.each([
    ["its jobs", jobTable],
    ["its due times", apps],
    ["its events", usageEvents],
  ])("the deletion takes %s with it", async (_name, table) => {
    const world = await setUp(NO_SHARED_ROOM);
    await world.insert(healthy());
    await world.insert(failing(1));
    const { writer, tablesWithRows } = await writerFirst(world.database, table, world.tick);
    expect(writer.status).toBe("fulfilled");
    expect(tablesWithRows).toEqual([]);
  });
});
