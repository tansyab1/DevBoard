import { eq, sql } from "drizzle-orm";
import { describe, expect, test, vi } from "vitest";
import { startSyncRun } from "@/features/sync/application";
import { writeWithLock } from "@/platform/db/instance-lock";
import type { apps as Apps } from "@/platform/db/schema";
import {
  githubConnection,
  instanceState,
  rateLimitState,
  syncRunItems,
  syncRuns,
  usageEvents,
} from "@/platform/db/schema";
import { createBudget } from "@/platform/github/budget";
import type { Jobs } from "@/platform/jobs";
import { createLogger } from "@/platform/logging";
import type { WorkerContext } from "@/worker/context";
import { tick } from "@/worker/handlers/tick";
import { registerQueues } from "@/worker/register";
import { createTickClock } from "@/worker/tick-clock";
import { activeInstance, jobRows, LOCK, start } from "./support/jobs";
import { setupPostgres } from "./support/postgres";
import { insertApp, present } from "./support/schema";

/* More of the tick: a budget without a row, the schedule of the reconcile, and a clock that was set back. */

const MINUTE = 60_000;
/** The requests of one sync. */
const SYNC_COST = 4;
/** 5,000 an hour give 30 scheduled tokens a minute. */
const APPS_A_MINUTE = 7;
const postgres = setupPostgres();

type AppRow = typeof Apps.$inferSelect;
type LimitRow = typeof rateLimitState.$inferInsert;
const inMinutes = (minutes: number) => new Date(Date.now() + minutes * MINUTE);

/** An instance without a request to GitHub so far, and so without a row for the limits. */
async function setUp() {
  const database = await activeInstance(postgres);
  const { app, owner } = database;
  await owner.insert(githubConnection).values({ installationId: 1, status: "connected" });
  const { jobs } = await start(database, "web");
  const log: Record<string, unknown>[] = [];
  const schedule = vi.fn<Jobs["schedule"]>((...given) => jobs.schedule(...given));
  const handlers: Parameters<Jobs["work"]>[0][] = [];
  const context = {
    database: app,
    // No worker takes a job here, so that the jobs of a tick stay in their queues.
    jobs: { ...jobs, schedule, work: (handler) => Promise.resolve(void handlers.push(handler)) },
    ticks: createTickClock(() => 0),
    log: createLogger((line) => log.push(JSON.parse(line) as Record<string, unknown>)),
    // No token is held here. After a deletion the tick asks for them (T-169).
    tokens: { get: () => Promise.reject(new Error("no token")), drop: () => Promise.resolve([]) },
  } as Pick<WorkerContext, "database" | "jobs" | "ticks" | "log" | "tokens"> as WorkerContext;
  const runOf = ({ run }: ReturnType<typeof tick>) =>
    run(null, { jobId: "", signal: new AbortController().signal, write: writeWithLock });
  const alone = tick(context);

  return {
    app,
    owner,
    log,
    schedule,
    /** A tick of a worker that has only this handler. */
    tick: () => runOf(alone),
    /** Starts the worker, and gives the tick that it has registered. */
    async startWorker() {
      await registerQueues(context);
      const registered = present(handlers.find(({ job }) => job.queue === "schedule-tick"));
      return () => runOf(registered);
    },
    /** A healthy app that is due. */
    insert: (values: Partial<AppRow> = {}) =>
      insertApp(database, {
        nextSyncAt: inMinutes(-0.1),
        lastAttemptAt: inMinutes(-12),
        lastSyncedAt: inMinutes(-12),
        ...values,
      }),
    queued: async (queue = "app-sync-scheduled") =>
      (await jobRows(app, queue)).map(({ data }) => (data as { appId: string }).appId),
    limits: () => app.select().from(rateLimitState),
    setLimits: async (row: Partial<LimitRow>) => {
      const hour = { resetAt: inMinutes(60), refilledAt: new Date() };
      const values = { resource: "rest" as const, limit: 5_000, used: 0, ...hour, ...row };
      await owner.delete(rateLimitState);
      await owner.insert(rateLimitState).values(values);
    },
    samples: () => app.$count(usageEvents, eq(usageEvents.event, "rate_limit_sampled")),
    setInterval: (syncIntervalMinutes: number) =>
      owner.update(instanceState).set({ syncIntervalMinutes }),
    reconcile: async () => {
      const { rows } = await app.execute<{ cron: string }>(
        sql`select cron from pgboss.schedule where name = 'installation-reconcile'`,
      );
      return rows.map(({ cron }) => cron);
    },
  };
}

type World = Awaited<ReturnType<typeof setUp>>;

/** Asks the real budget for all requests of so many scheduled syncs, and counts the refused ones. */
async function refusedOf({ app }: World, syncs: number): Promise<number> {
  const nothing = () => {};
  const budget = createBudget({
    database: app,
    clock: { now: () => Date.now(), wait: () => Promise.resolve() },
    random: () => 0,
    log: createLogger(nothing),
    onResume: nothing,
    pauses: {} as never,
  });
  let refused = 0;
  for (let left = syncs * SYNC_COST; left > 0; left -= 1) {
    const request = { purpose: "scheduled", resource: "rest", cost: 1 } as const;
    const answer = await budget.reserve({ ...request, repository: undefined });
    if (!answer.isGranted) refused += 1;
    else await answer.settle({ isSent: true, status: 200, numbers: null, hit: null });
  }
  return refused;
}

describe("a fresh installation, without a row for the limits", () => {
  test("the first tick starts the bucket, and the next one queues what it can pay for", async () => {
    const world = await setUp();
    for (let left = 20; left > 0; left -= 1) await world.insert();

    await world.tick();
    // The bucket of the budget starts empty, so the first requests would find no token.
    const first = await world.queued();
    expect(await refusedOf(world, first.length)).toBe(0);
    expect(await world.limits()).toMatchObject([
      { resource: "rest", limit: 5_000, used: 0, scheduledTokens: 0, starTokens: 0 },
    ]);

    // A minute later. No request has left meanwhile.
    await world.owner.update(rateLimitState).set({ refilledAt: inMinutes(-1) });
    await world.tick();
    const queued = await world.queued();
    expect(queued).toHaveLength(APPS_A_MINUTE);
    expect(await refusedOf(world, queued.length)).toBe(0);
  });

  test("ticks one after the other do not start the bucket again", async () => {
    const world = await setUp();
    await world.insert();
    await world.tick();
    const before = await world.limits();
    await world.tick();
    expect(await world.limits()).toEqual(before);
  });

  test("without an app the row is left to the budget, which remembers what was used", async () => {
    const world = await setUp();
    await world.insert({ visibility: "hidden", hiddenAt: new Date() });
    await world.tick();
    expect(await world.limits()).toEqual([]);
  });

  test("a row that the budget stores at the same time stays as it is", async () => {
    const world = await setUp();
    await world.insert();
    // The tick has read that there is no row when the budget stores one.
    await world.owner.execute(sql`
      create function other_row() returns trigger language plpgsql as $$ begin
        if pg_trigger_depth() = 1 then
          insert into rate_limit_state (resource, "limit", used, reset_at, refilled_at)
          values ('rest', 6000, 123, now() + interval '1 hour', now());
        end if;
        return new;
      end $$`);
    await world.owner.execute(sql`
      create trigger other_row before insert on rate_limit_state
      for each row execute function other_row()`);
    await world.tick();
    expect(await world.limits()).toMatchObject([{ limit: 6_000, used: 123 }]);
  });
});

describe("the schedule of installation-reconcile", () => {
  test("it follows a change of the interval at the next tick, and only then", async () => {
    const world = await setUp();
    const run = await world.startWorker();
    expect(await world.reconcile()).toEqual(["*/15 * * * *"]);
    world.schedule.mockClear();
    await run();
    expect(world.schedule).not.toHaveBeenCalled();

    await world.setInterval(5);
    await run();
    await run();
    expect(world.schedule).toHaveBeenCalledTimes(1);
    expect(await world.reconcile()).toEqual(["*/5 * * * *"]);
    expect(world.log).toEqual([]);
  });

  test('after "Delete all data" the first tick of the new start sets the default interval', async () => {
    const world = await setUp();
    await world.setInterval(5);
    const run = await world.startWorker();
    expect(await world.reconcile()).toEqual(["*/5 * * * *"]);

    const { owner } = world;
    await owner.delete(instanceState);
    await owner.insert(instanceState).values({ dataGeneration: 2 });
    await run();
    await owner.update(instanceState).set({ status: "active" });
    await run();
    expect(await world.reconcile()).toEqual(["*/15 * * * *"]);
  });

  test("while the connection has too many permissions, it follows too", async () => {
    // Only the reconcile finds out that they are correct again (R-003).
    const world = await setUp();
    const run = await world.startWorker();
    await world.owner.update(githubConnection).set({ status: "excess_permissions" });
    await world.setInterval(10);
    await run();
    expect(await world.reconcile()).toEqual(["*/10 * * * *"]);
  });

  test("a failure does not stop the tick, and the next tick tries again", async () => {
    const world = await setUp();
    const run = await world.startWorker();
    await world.setLimits({ scheduledTokens: 60 });
    const id = await world.insert();
    await world.setInterval(5);
    world.schedule.mockRejectedValueOnce(new Error("no answer"));

    await run();
    expect(await world.queued()).toEqual([id]);
    expect(await world.samples()).toBe(1);
    expect(await world.reconcile()).toEqual(["*/15 * * * *"]);
    expect(world.log).toEqual([
      expect.objectContaining({ level: "error", msg: "the reconcile keeps its old interval" }),
    ]);

    await run();
    expect(await world.reconcile()).toEqual(["*/5 * * * *"]);
  });
});

test("after the clock was set back, an app whose last attempt is in the future does not starve", async () => {
  const world = await setUp();
  const starving = await world.insert({ lastAttemptAt: inMinutes(300) });
  // With tokens for one sync a tick, there is always another app that is due.
  for (const minutes of [-40, -30, -20]) await world.insert({ lastAttemptAt: inMinutes(minutes) });
  await world.setLimits({ scheduledTokens: SYNC_COST });
  await world.tick();
  expect(await world.queued()).toEqual([starving]);
});

test("the same numbers are stored again for the data after a deletion", async () => {
  const world = await setUp();
  await world.setLimits({ used: 100 });
  await world.tick();
  await world.tick();
  expect(await world.samples()).toBe(1);
  await world.owner.delete(usageEvents);
  await world.owner.update(instanceState).set({ dataGeneration: 9 });
  await world.tick();
  expect(await world.samples()).toBe(1);
});

describe("an app that is due and has an item that waits", () => {
  const SHARED = "app-sync";
  /** The app was read as a whole an hour ago. Its item has no job, as after a wait for the budget. */
  async function withItem(
    values: Partial<AppRow> = {},
    kind: "refresh_app" | "import" = "refresh_app",
  ) {
    const world = await setUp();
    await world.setLimits({ scheduledTokens: 60 });
    const appId = await world.insert({ lastFullSyncAt: inMinutes(-60), ...values });
    await writeWithLock(world.app, LOCK, (tx) => startSyncRun(tx, { kind, appIds: [appId] }));
    const endJobs = () =>
      world.owner.execute(sql`update pgboss.job set state = 'completed' where name = ${SHARED}`);
    return { ...world, appId, endJobs };
  }

  test.each(["refresh_app", "import"] as const)("gets one sync, in app-sync: %s", async (kind) => {
    const world = await withItem({}, kind);
    const other = await world.insert({ lastFullSyncAt: inMinutes(-60) });
    await world.tick();
    expect(await world.queued(SHARED)).toEqual([world.appId]);
    expect(await world.queued()).toEqual([other]);
  });

  test.each([
    ["was never made", null],
    ["is a day old", inMinutes(-24 * 60)],
    ["is from before the clock was set back", inMinutes(60)],
  ])("gets its full pass too if the last one %s", async (_when, lastFullSyncAt) => {
    const world = await withItem({ lastFullSyncAt });
    await world.tick();
    expect(await world.queued(SHARED)).toEqual([world.appId]);
    expect(await world.queued()).toEqual([world.appId]);
  });

  test("gets its scheduled sync if the shared budget has no room for the item", async () => {
    const world = await withItem();
    await world.setLimits({ scheduledTokens: 60, used: 2_350 });
    await world.tick();
    expect(await world.queued(SHARED)).toEqual([]);
    expect(await world.queued()).toEqual([world.appId]);
  });

  test("gets a sync at each tick while a pause ends them", async () => {
    const world = await withItem();
    await world.tick();
    // GitHub's limit was reached: the item waits for its end, and the app stays due.
    await world.endJobs();
    await world.owner
      .update(syncRunItems)
      .set({ status: "deferred", deferredReason: "rate_limit", expectedAt: inMinutes(5) });
    await world.tick();
    const rows = await jobRows(world.app, SHARED);
    expect(rows.map(({ state }) => state).toSorted()).toEqual(["completed", "created"]);
    expect(await world.queued()).toEqual([]);
  });

  test("gets its scheduled sync at the next tick if the item ends without a sync", async () => {
    const world = await withItem();
    await world.tick();
    expect(await world.queued()).toEqual([]);
    await world.endJobs();
    await world.owner.update(syncRunItems).set({ status: "failed", errorCode: "github_error" });
    await world.owner.update(syncRuns).set({ status: "completed", finishedAt: new Date() });
    await world.tick();
    expect(await world.queued()).toEqual([world.appId]);
  });
});
