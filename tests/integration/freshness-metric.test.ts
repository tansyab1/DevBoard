import { eq, sql } from "drizzle-orm";
import { describe, expect, onTestFinished, test, vi } from "vitest";
import { recordFreshnessCheck } from "@/features/usage/application";
import { storeFreshnessCheck } from "@/features/usage/infrastructure/freshness";
import {
  apps,
  instanceState,
  rateLimitState,
  syncPauses,
  usageDailyStats,
} from "@/platform/db/schema";
import { deleteWithLock, writeWithLock } from "@/platform/db/instance-lock";
import { logger } from "@/platform/logging";
import { isHealthy } from "@/platform/github/breaker/choice";
import { deleteEverything, deletionFirst, writerFirst } from "@/tests/support/deletion-race";
import type { WorkerContext } from "@/worker/context";
import { tick } from "@/worker/handlers/tick";
import { activeInstance, LOCK, start } from "./support/jobs";
import { setupPostgres } from "./support/postgres";
import { newApp } from "./support/schema";

type Pause = typeof syncPauses.$inferInsert;
type AppValues = Partial<typeof apps.$inferInsert>;

const MINUTE = 60_000;
const NOW = new Date("2026-12-29T12:00:00.000Z");
const TODAY = "2026-12-29";
const { generation } = LOCK;

const postgres = setupPostgres();

const ago = (minutes: number) => new Date(NOW.getTime() - minutes * MINUTE);
const synced = (minutes: number, more: AppValues = {}): AppValues => ({
  lastSyncedAt: ago(minutes),
  ...more,
});
const failing = (minutes: number): AppValues => synced(minutes, { consecutiveFailures: 1 });
const times = <T>(count: number, make: () => T): T[] => Array.from({ length: count }, make);
/** From so many minutes ago until so many minutes ago, or still open. */
const pause = (kind: Pause["kind"], from: number, until?: number): Pause => ({
  kind,
  startedAt: ago(from),
  endedAt: until === undefined ? null : ago(until),
});

/** What one check adds, if it passes in every way. */
const ALL = {
  freshness_checks: 1,
  freshness_passed: 1,
  freshness_passed_raw: 1,
  freshness_checks_in_limit: 1,
  freshness_healthy_passed: 1,
};
const NONE_BUT_THE_CHECK = {
  ...ALL,
  freshness_passed: 0,
  freshness_passed_raw: 0,
  freshness_healthy_passed: 0,
};
const ONLY_WITH_PAUSES = { ...ALL, freshness_passed_raw: 0 };

async function setUp(portfolio: readonly AppValues[], pauses: readonly Pause[] = []) {
  const database = await activeInstance(postgres);
  const { app } = database;
  if (portfolio.length > 0)
    await app.insert(apps).values(portfolio.map((values) => newApp(values)));
  if (pauses.length > 0) await app.insert(syncPauses).values([...pauses]);
  return {
    database,
    check: (now = NOW) => storeFreshnessCheck(app, { generation, now }),
    totals: async (day = TODAY) => {
      const rows = await app.select().from(usageDailyStats).where(eq(usageDailyStats.day, day));
      return Object.fromEntries(rows.map(({ metric, value }) => [metric, value]));
    },
  };
}

/** The totals after one check of these rows. */
async function checkOf(portfolio: readonly AppValues[], pauses: readonly Pause[] = []) {
  const world = await setUp(portfolio, pauses);
  expect(await world.check()).toBe(true);
  return world.totals();
}

describe("the age of an app", () => {
  test("15 minutes pass, and a millisecond more does not", async () => {
    expect(await checkOf([synced(1), synced(15)])).toEqual(ALL);
    const late = { lastSyncedAt: new Date(ago(15).getTime() - 1) };
    expect(await checkOf([synced(1), late])).toEqual(NONE_BUT_THE_CHECK);
  });

  test("a sync that started after the tick passes", async () => {
    expect(await checkOf([synced(-1)], [pause("outage", 5, 1)])).toEqual(ALL);
  });

  test("a hidden app is not checked and not counted", async () => {
    const hidden = { visibility: "hidden", hiddenAt: ago(1) } as const;
    expect(await checkOf([synced(1), synced(90, hidden)])).toEqual(ALL);
    // 1 failing app of 2 visible ones is in the limit, and 2 are not, with 18 more hidden ones.
    const others = times(18, () => synced(1, hidden));
    const outside = { ...ALL, freshness_checks_in_limit: 0, freshness_healthy_passed: 0 };
    expect(await checkOf([failing(1), failing(1), ...others])).toEqual(outside);
  });

  test("an app that was never synced fails the strict and the raw value and is not healthy", async () => {
    expect(await checkOf([synced(1), {}])).toEqual({
      ...ALL,
      freshness_passed: 0,
      freshness_passed_raw: 0,
    });
  });

  test("without an app, no app is late", async () => {
    expect(await checkOf([])).toEqual(ALL);
  });
});

describe("the time of pauses is left out", () => {
  test("overlapping pauses count once", async () => {
    // Together they cover 25 minutes, and added up 45.
    const pauses = [
      pause("worker_stop", 35, 20),
      pause("rate_limit", 30, 15),
      pause("outage", 25, 10),
    ];
    expect(await checkOf([synced(40)], pauses)).toEqual(ONLY_WITH_PAUSES);
    expect(await checkOf([synced(41)], pauses)).toEqual(NONE_BUT_THE_CHECK);
  });

  test("pauses with a gap count both, without the gap", async () => {
    const pauses = [pause("worker_stop", 24, 19), pause("rate_limit", 10, 5)];
    expect(await checkOf([synced(25)], pauses)).toEqual(ONLY_WITH_PAUSES);
    expect(await checkOf([synced(26)], pauses)).toEqual(NONE_BUT_THE_CHECK);
  });

  test("an open pause counts until now", async () => {
    const pauses = [pause("rate_limit", 20)];
    expect(await checkOf([synced(35)], pauses)).toEqual(ONLY_WITH_PAUSES);
    expect(await checkOf([synced(36)], pauses)).toEqual(NONE_BUT_THE_CHECK);
  });

  test("a pause that ends or starts after now counts only until now", async () => {
    const pauses = [pause("rate_limit", 20, -60), pause("outage", -1, -2), pause("outage", -3)];
    expect(await checkOf([synced(35)], pauses)).toEqual(ONLY_WITH_PAUSES);
    expect(await checkOf([synced(36)], pauses)).toEqual(NONE_BUT_THE_CHECK);
  });

  test("a pause counts only since the last sync of the app", async () => {
    const pauses = [pause("outage", 60, 10)];
    expect(await checkOf([synced(25)], pauses)).toEqual(ONLY_WITH_PAUSES);
    expect(await checkOf([synced(70)], pauses)).toEqual(NONE_BUT_THE_CHECK);
    expect(await checkOf([synced(16)], [pause("outage", 60, 16)])).toEqual(NONE_BUT_THE_CHECK);
  });

  test("of a pause that began before the last sync, only the rest counts", async () => {
    expect(await checkOf([synced(25)], [pause("outage", 60, 15)])).toEqual(ONLY_WITH_PAUSES);
    expect(await checkOf([synced(26)], [pause("outage", 60, 16)])).toEqual(NONE_BUT_THE_CHECK);
  });

  test("a pause that only an older app had changes nothing for a newer one", async () => {
    const pauses = [pause("outage", 60, 50), pause("outage", 48, 30), pause("outage", 17)];
    expect(await checkOf([synced(60), synced(29)], pauses)).toEqual(ONLY_WITH_PAUSES);
  });

  test("the pauses of the oldest late app count too", async () => {
    const pauses = [pause("outage", 95, 42), pause("rate_limit", 40, 10)];
    expect(await checkOf([synced(1), synced(40), synced(98)], pauses)).toEqual(ONLY_WITH_PAUSES);
    expect(await checkOf([synced(40), synced(99)], pauses)).toEqual(NONE_BUT_THE_CHECK);
  });

  test("outage_partial is left out like outage", async () => {
    for (const kind of ["outage", "outage_partial", "worker_stop", "rate_limit"] as const) {
      expect(await checkOf([synced(40)], [pause(kind, 30, 5)]), kind).toEqual(ONLY_WITH_PAUSES);
    }
  });

  test("freshness_passed_raw ignores every pause", async () => {
    const pauses = [
      pause("worker_stop", 40, 30),
      pause("rate_limit", 30, 20),
      pause("outage", 20, 10),
      pause("outage_partial", 10),
    ];
    expect(await checkOf([synced(16)], pauses)).toEqual(ONLY_WITH_PAUSES);
    expect(await checkOf([synced(15)], pauses)).toEqual(ALL);
  });

  test("budget delay fails the check", async () => {
    const world = await setUp([synced(1), synced(20)]);
    await world.database.app.insert(rateLimitState).values({
      resource: "rest",
      limit: 5_000,
      used: 2_500,
      resetAt: ago(-30),
      refilledAt: NOW,
    });
    expect(await world.check()).toBe(true);
    expect(await world.totals()).toEqual(NONE_BUT_THE_CHECK);
  });
});

describe("while apps are failing", () => {
  const OUTSIDE = {
    ...ALL,
    freshness_passed: 0,
    freshness_passed_raw: 0,
    freshness_checks_in_limit: 0,
    freshness_healthy_passed: 0,
  };
  const FAILS_STRICT = { ...ALL, freshness_passed: 0, freshness_passed_raw: 0 };
  const portfolio = (healthyCount: number, failingCount: number) => [
    ...times(healthyCount, () => synced(1)),
    ...times(failingCount, () => failing(40)),
  ];

  test("20 of 200 failing counts in the limit, 21 does not", async () => {
    expect(await checkOf(portfolio(180, 20))).toEqual(FAILS_STRICT);
    expect(await checkOf(portfolio(179, 21))).toEqual(OUTSIDE);
  });

  test("10% is rounded down", async () => {
    expect(await checkOf(portfolio(27, 2))).toEqual(FAILS_STRICT);
    expect(await checkOf(portfolio(26, 3))).toEqual(OUTSIDE);
  });

  test("with 5 apps 1 failing app is within the limit", async () => {
    expect(await checkOf(portfolio(4, 1))).toEqual(FAILS_STRICT);
    expect(await checkOf(portfolio(3, 2))).toEqual(OUTSIDE);
  });

  test("a failing app fails freshness_passed and not freshness_healthy_passed", async () => {
    expect(await checkOf([synced(1), failing(16)])).toEqual(FAILS_STRICT);
    // A late healthy app fails both, and the check stays in the limit.
    expect(await checkOf([synced(16), failing(1)])).toEqual(NONE_BUT_THE_CHECK);
  });

  test("an app that was never synced is not failing, also after a failure", async () => {
    const neverSynced = { consecutiveFailures: 1 };
    const found = await checkOf([...portfolio(8, 0), neverSynced, neverSynced]);
    expect(found).toEqual(FAILS_STRICT);
  });

  test("an app is healthy here if it is healthy for the breaker", async () => {
    const answers: boolean[] = [];
    for (const visibility of ["visible", "hidden"] as const) {
      for (const lastSyncedAt of [ago(90), null]) {
        for (const consecutiveFailures of [0, 1, 3]) {
          const hiddenAt = visibility === "hidden" ? NOW : null;
          const state = { visibility, lastSyncedAt, consecutiveFailures };
          // The only app is late, so the healthy value fails exactly if the app is healthy.
          const totals = await checkOf([{ ...state, hiddenAt }]);
          const isHealthyHere = totals.freshness_healthy_passed === 0;
          const app = { ...state, appId: "app", owner: "some-owner", name: "repo" };
          expect(isHealthyHere, JSON.stringify(state)).toBe(isHealthy(app));
          answers.push(isHealthyHere);
        }
      }
    }
    expect(answers.filter(Boolean)).toHaveLength(1);
  });

  test("the healthy value leaves the pauses out too", async () => {
    const pauses = [pause("outage_partial", 20, 5)];
    expect(await checkOf([synced(30), failing(60)], pauses)).toEqual(FAILS_STRICT);
  });
});

describe("the totals of a day", () => {
  test("every check adds to them", async () => {
    const world = await setUp([synced(14)]);
    await world.check();
    await world.check(ago(-1));
    await world.check(ago(-2));
    expect(await world.totals()).toEqual({
      freshness_checks: 3,
      freshness_passed: 2,
      freshness_passed_raw: 2,
      freshness_checks_in_limit: 3,
      freshness_healthy_passed: 2,
    });
  });

  test("a day is one of UTC, also with another time zone of the database", async () => {
    const world = await setUp([]);
    const { $client } = world.database.app;
    // One connection does all of this test, because nothing runs at the same time.
    await $client.query("set timezone to 'Pacific/Kiritimati'");
    await world.check(new Date("2026-12-29T23:59:59.999Z"));
    await world.check(new Date("2026-12-30T00:00:00.000Z"));
    expect(await world.totals("2026-12-29")).toEqual(ALL);
    expect(await world.totals("2026-12-30")).toEqual(ALL);
    expect($client.totalCount).toBe(1);
  });

  test("no check while the worker is stopped", async () => {
    const world = await setUp([synced(50)]);
    await world.check(ago(40));
    // Then no tick runs for 40 minutes. The next worker stores the stop, and its first tick checks once.
    await world.database.app.insert(syncPauses).values(pause("worker_stop", 40, 0));
    await world.check();
    expect(await world.totals()).toEqual({
      freshness_checks: 2,
      freshness_passed: 2,
      freshness_passed_raw: 1,
      freshness_checks_in_limit: 2,
      freshness_healthy_passed: 2,
    });
  });
});

describe("the check of a tick", () => {
  /** The real tick. `after` runs when its transaction has ended, and may change what it answers. */
  async function tickOf({ database }: Awaited<ReturnType<typeof setUp>>) {
    const { jobs } = await start(database, "web");
    const tokens = { drop: () => Promise.resolve([]) };
    const context = { database: database.app, jobs, ticks: { finished: vi.fn() }, tokens };
    const { run } = tick(context as unknown as WorkerContext);
    const { signal } = new AbortController();
    return (after: (value: { now: Date }) => unknown = (value) => value) => {
      const write = async (...input: Parameters<typeof writeWithLock>) => {
        const result = await writeWithLock(...input);
        if (result.outcome === "refused") return result;
        return { ...result, value: await after(result.value as { now: Date }) };
      };
      return run(null, { jobId: "", signal, write: write as typeof writeWithLock });
    };
  }

  test("each tick writes all five totals", async () => {
    const world = await setUp([]);
    const { app } = world.database;
    const ago = (minutes: number) => new Date(Date.now() - minutes * MINUTE);
    // In no slot and not due, so the ticks change nothing. Late by hours, except for the pause.
    const nextSyncAt = ago(-60);
    await app.insert(apps).values(newApp({ lastSyncedAt: ago(500), nextSyncAt }));
    await app.insert(syncPauses).values({ kind: "outage", startedAt: ago(499) });
    const runTick = await tickOf(world);
    await runTick();
    await runTick();

    const rows = await app.select().from(usageDailyStats);
    const sum = (wanted: string) =>
      rows.filter(({ metric }) => metric === wanted).reduce((all, { value }) => all + value, 0);
    // Added up, because midnight may lie between the two.
    expect(Object.fromEntries(Object.keys(ALL).map((metric) => [metric, sum(metric)]))).toEqual({
      freshness_checks: 2,
      freshness_passed: 2,
      freshness_passed_raw: 0,
      freshness_checks_in_limit: 2,
      freshness_healthy_passed: 2,
    });
  });

  test("a deletion after the transaction of the tick leaves no total, also after a new sign-in", async () => {
    const world = await setUp([]);
    const { app, owner } = world.database;
    const runTick = await tickOf(world);
    const deleted = vi.fn();
    await runTick(async (value) => {
      await deleteWithLock(app, deleteEverything);
      await owner.update(instanceState).set({ status: "active" });
      deleted();
      return value;
    });
    expect(deleted).toHaveBeenCalledTimes(1);
    expect(await app.$count(usageDailyStats)).toBe(0);
    await runTick();
    expect(await app.$count(usageDailyStats)).toBe(5);
  });

  test("the check is of the time of the tick, not of the present one", async () => {
    const now = new Date("2026-01-05T12:00:00.000Z");
    const lastSyncedAt = new Date(now.getTime() - 16 * MINUTE);
    const nextSyncAt = new Date(Date.now() + 60 * MINUTE);
    const world = await setUp([{ lastSyncedAt, nextSyncAt }]);
    await (
      await tickOf(world)
    )((value) => ({ ...value, now }));
    expect(await world.totals("2026-01-05")).toEqual(NONE_BUT_THE_CHECK);
    expect(await world.database.app.$count(usageDailyStats)).toBe(5);
  });

  test("a failure of the database is logged and does not stop the tick", async () => {
    const world = await setUp([synced(1)]);
    const { app: database, owner } = world.database;
    const warn = vi.spyOn(logger, "warn").mockImplementation(() => {});
    onTestFinished(() => warn.mockRestore());
    await owner.execute(sql`alter table usage_daily_stats rename to elsewhere`);
    expect(await recordFreshnessCheck({ database, generation, now: NOW })).toBe(false);
    expect(warn.mock.calls).toEqual([["A freshness check was not stored.", {}, expect.any(Error)]]);
    await owner.execute(sql`alter table elsewhere rename to usage_daily_stats`);
    expect(await recordFreshnessCheck({ database, generation, now: NOW })).toBe(true);
    expect(await world.totals()).toEqual(ALL);
  });
});

describe('"Delete all data"', () => {
  test("a check that waits for a deletion writes no total", async () => {
    const world = await setUp([synced(1)]);
    const { writer, tablesWithRows } = await deletionFirst(world.database, () => world.check());
    expect(writer).toEqual({ status: "fulfilled", value: false });
    expect(tablesWithRows).toEqual([]);
  });

  test("a deletion waits for a check that has started, and deletes its totals", async () => {
    const world = await setUp([synced(1)]);
    const race = await writerFirst(world.database, usageDailyStats, () => world.check());
    expect(race.writer).toEqual({ status: "fulfilled", value: true });
    expect(race.tablesWithRows).toEqual([]);
  });

  test("a check of an older state of the data stores nothing", async () => {
    const world = await setUp([synced(1)]);
    const old = { generation: generation - 1, now: NOW };
    expect(await storeFreshnessCheck(world.database.app, old)).toBe(false);
    expect(await world.totals()).toEqual({});
  });

  test("nothing is stored while the instance is unconfigured", async () => {
    const world = await setUp([synced(1)]);
    await world.database.owner.update(instanceState).set({ status: "unconfigured" });
    expect(await world.check()).toBe(false);
    expect(await world.totals()).toEqual({});
  });
});
