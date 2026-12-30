import { asc, sql, type SQL } from "drizzle-orm";
import { getTableConfig, type PgTable } from "drizzle-orm/pg-core";
import { beforeEach, describe, expect, test, vi } from "vitest";
import type { Database } from "@/platform/db";
import { writeWithLock } from "@/platform/db/instance-lock";
import * as schema from "@/platform/db/schema";
import { createLogger } from "@/platform/logging";
import { createFactories } from "@/tests/factories";
import { backendOf, track, waitBehind } from "@/tests/support/deletion-race";
import { runMaintenance, type MaintenanceRun } from "@/worker/handlers/maintenance";
import { activeInstance } from "./support/jobs";
import { setupPostgres, type TestDatabase } from "./support/postgres";

/* What `maintenance` does with a clock that was wrong, and with two runs at once. */

const { usageDailyStats, usageEvents } = schema;
type Stat = typeof usageDailyStats.$inferSelect;
type EventRow = typeof usageEvents.$inferInsert;

/** 03:30 UTC, as the schedule says. */
const night = (day: string) => new Date(`${day}T03:30:00.000Z`);
const at = (day: string, time = "12:00:00.000") => new Date(`${day}T${time}Z`);
const NOW = night("2026-12-29");
const YESTERDAY = "2026-12-28";
/** More than 14 days before `NOW`. */
const OLD = "2026-12-10";

const postgres = setupPostgres();
let database: TestDatabase;
let db: Database;
let log: Record<string, unknown>[];

beforeEach(async () => {
  database = await activeInstance(postgres);
  db = database.app;
  log = [];
});

const run = (options: Partial<MaintenanceRun> = {}) =>
  runMaintenance({
    database: db,
    log: createLogger((line) => log.push(JSON.parse(line) as Record<string, unknown>)),
    signal: new AbortController().signal,
    write: writeWithLock,
    now: NOW,
    ...options,
  });

const add = (...events: EventRow[]) => database.owner.insert(usageEvents).values(events);
const insert = (table: PgTable, ...rows: object[]) => database.owner.insert(table).values(rows);
const sync = (occurredAt: Date, trigger = "scheduled"): EventRow => ({
  event: "sync_completed",
  occurredAt,
  fields: { trigger, duration_ms: 1 },
});
const sample = (occurredAt: Date, remaining: number): EventRow => ({
  event: "rate_limit_sampled",
  occurredAt,
  fields: { resource: "rest", remaining, limit: 5_000 },
});
/** A record of low volume, which shows that the instance was at work. */
const activeOn = (day: string) => add({ event: "session_started", occurredAt: at(day) });
const isSync = sql`${usageEvents.event} <> 'session_started'`;

const stat = (day: string, metric: Stat["metric"], value = 1): Stat => ({ day, metric, value });
const addStats = (...rows: Stat[]) => database.owner.insert(usageDailyStats).values(rows);
/** The numbers of each day that are not 0. */
async function stats(): Promise<Record<string, Record<string, number>>> {
  const found = await db.select().from(usageDailyStats).orderBy(asc(usageDailyStats.day));
  const days: Record<string, Record<string, number>> = {};
  for (const { day, metric, value } of found) {
    if (value > 0) days[day] = { ...days[day], [metric]: value };
  }
  return days;
}
const count = (table: PgTable, where?: SQL) => db.$count(table, where);

describe("a day that was marked as finished too early", () => {
  test("a run 10 days ahead, then a clock that is right again: every sync is in the totals", async () => {
    await activeOn(YESTERDAY);
    await add(
      sync(at("2026-12-29", "01:00:00.000")),
      sample(at("2026-12-29", "01:00:00.000"), 4_000),
    );
    await run({ now: night("2027-01-08") });
    expect(await stats()).toMatchObject({
      "2026-12-29": { sync_completed_scheduled: 1, totals_done: 1 },
      "2027-01-07": { totals_done: 1 },
    });

    const days = ["2026-12-29", "2026-12-30", "2026-12-31", "2027-01-01", "2027-01-02"];
    await add(...days.flatMap((day) => [sync(at(day)), sync(at(day), "webhook")]));
    await add(sample(at("2026-12-29"), 1_000));
    await activeOn("2027-01-29");
    await run({ now: night("2027-01-30") });

    const right = {
      "2026-12-29": {
        sync_completed_scheduled: 2,
        sync_completed_webhook: 1,
        budget_share_peak: 0.8,
        totals_done: 1,
      },
      ...Object.fromEntries(
        days
          .slice(1)
          .map((day) => [
            day,
            { sync_completed_scheduled: 1, sync_completed_webhook: 1, totals_done: 1 },
          ]),
      ),
    };
    expect(await stats()).toMatchObject(right);
    expect(await count(usageEvents, isSync)).toBe(0);
    expect(log).toEqual([]);

    await run({ now: night("2027-01-30") });
    expect(await stats()).toMatchObject(right);
  });

  test("no total falls and nothing counts twice, also if a part of the raw events is gone", async () => {
    await activeOn(YESTERDAY);
    // The total holds all of the events that are left.
    await addStats(
      stat(OLD, "totals_done"),
      stat(OLD, "sync_completed_scheduled", 10),
      stat(OLD, "freshness_checks", 1440),
      stat(OLD, "budget_share_peak", 0.5),
    );
    await add(sync(at(OLD)), sync(at(OLD)), sample(at(OLD), 1_000));
    // One sync was added up and deleted, and three came later. Nothing says that there were four.
    await addStats(
      stat("2026-12-11", "totals_done"),
      stat("2026-12-11", "sync_completed_scheduled"),
    );
    await add(sync(at("2026-12-11")), sync(at("2026-12-11")), sync(at("2026-12-11")));

    await run();
    await run();

    expect(await stats()).toMatchObject({
      [OLD]: {
        totals_done: 1,
        sync_completed_scheduled: 10,
        freshness_checks: 1440,
        budget_share_peak: 0.8,
      },
      "2026-12-11": { totals_done: 1, sync_completed_scheduled: 3 },
    });
    expect(await count(usageEvents, isSync)).toBe(0);
  });

  test("the new totals and the deletion are one transaction", async () => {
    await activeOn(YESTERDAY);
    await addStats(stat(OLD, "totals_done"));
    await add(sync(at(OLD)));
    await database.owner.execute(sql`revoke delete on usage_events from devboard_app`);

    await expect(run()).rejects.toThrow("internal_error");

    expect((await stats())[OLD]).toEqual({ totals_done: 1 });
    expect(await count(usageEvents, isSync)).toBe(1);
  });

  test("a run that ends after the first batch leaves the total of all events", async () => {
    await activeOn(YESTERDAY);
    await addStats(stat(OLD, "totals_done"));
    await add(...Array.from({ length: 5_001 }, () => sync(at(OLD))));
    const stop = new AbortController();
    const interrupted = run({
      signal: stop.signal,
      write: async (...given) => {
        stop.signal.throwIfAborted();
        const result = await writeWithLock(...given);
        if ((await count(usageEvents, isSync)) === 1) stop.abort(new Error("stopped"));
        return result;
      },
    });
    await expect(interrupted).rejects.toThrow("stopped");
    expect((await stats())[OLD]).toEqual({ totals_done: 1, sync_completed_scheduled: 5_001 });

    await run();
    expect((await stats())[OLD]).toEqual({ totals_done: 1, sync_completed_scheduled: 5_001 });
    expect(await count(usageEvents, isSync)).toBe(0);
  });

  test("an event that comes while a batch waits is in the totals too", async () => {
    await activeOn(YESTERDAY);
    await addStats(stat(OLD, "totals_done"));
    await add(sync(at(OLD)), sync(at(OLD)));
    await insert(schema.apps, createFactories({ now: NOW }).app());

    // A purge holds the app, and the first batch waits for it.
    const running = await database.owner.transaction(async (purge) => {
      await purge.select().from(schema.apps).for("update");
      const started = track(run());
      await waitBehind(database.owner, await backendOf(purge), started, "wait for the purge");
      await add(sync(at(OLD)));
      return started;
    });

    expect(await running.settled).toEqual({ status: "fulfilled", value: undefined });
    expect((await stats())[OLD]).toEqual({ totals_done: 1, sync_completed_scheduled: 3 });
    expect(await count(usageEvents, isSync)).toBe(0);
  });

  test("an event that cannot be added up keeps the raw events of its day", async () => {
    await activeOn(YESTERDAY);
    await addStats(stat(OLD, "totals_done"));
    await add(sync(at(OLD)), sync(at(OLD), "nobody knows"), sync(at("2026-12-11")));

    await expect(run()).rejects.toThrow("internal_error");

    expect((await stats())[OLD]).toEqual({ totals_done: 1 });
    expect(await count(usageEvents, isSync)).toBe(2);
  });
});

describe("events far from today", () => {
  beforeEach(() => activeOn(YESTERDAY));

  test("events of the future stay and are not added up", async () => {
    await add(sync(new Date("2027-06-01T00:00:00.000Z")));
    await run();
    expect(await count(usageEvents, isSync)).toBe(1);
    expect(Object.keys(await stats())).toEqual([YESTERDAY]);
  });

  test("events from before the 13 months are added up without the empty days between", async () => {
    await add(sync(new Date("1970-01-01T00:00:00.000Z")));
    const written: unknown[] = [];
    await run({
      write: async (...given) => {
        const result = await writeWithLock(...given);
        written.push(result);
        return result;
      },
    });
    expect(await count(usageEvents, isSync)).toBe(0);
    expect(Object.keys(await stats()).at(0)).toBe("2025-11-29");
    expect(written.length).toBeLessThan(420);
  });
});

test("a day is one of UTC, whatever the time zone of the connection is", async () => {
  await postgres.asSuperuser(`ALTER DATABASE ${database.name} SET timezone TO 'Pacific/Auckland'`);
  expect((await db.execute(sql`show timezone`)).rows).toEqual([{ TimeZone: "Pacific/Auckland" }]);
  const first = at("2026-12-27", "23:59:59.999");
  await add(sync(first), sync(at(YESTERDAY, "00:00:00.000")), sync(at(YESTERDAY, "23:59:59.999")));
  await add(sync(at("2026-12-29", "00:00:00.000")));

  await run({ now: at(YESTERDAY, "23:59:59.999") });
  expect(await stats()).toEqual({ "2026-12-27": { sync_completed_scheduled: 1, totals_done: 1 } });

  await run({ now: at("2026-12-29", "00:00:00.000") });
  expect(await stats()).toEqual({
    "2026-12-27": { sync_completed_scheduled: 1, totals_done: 1 },
    [YESTERDAY]: { sync_completed_scheduled: 2, totals_done: 1 },
  });
});

describe("without a record of the last 14 days", () => {
  const session = (name: string, lastSeenAt: Date) => ({
    tokenHash: name.repeat(64),
    lastSeenAt,
    absoluteExpiresAt: night("2027-01-01"),
  });
  const delivery = {
    deliveryId: "00000000-0000-4000-8000-000000000001",
    event: "push",
    receivedAt: at("2026-01-01"),
    outcome: "accepted",
  };

  test("sessions that cannot be deleted fail the job", async () => {
    await insert(schema.sessions, session("a", at("2026-12-01")));
    await database.owner.execute(sql`revoke delete on sessions from devboard_app`);
    await expect(run()).rejects.toThrow("internal_error");
  });

  test("the totals of each night count as records, so a worker that runs goes on cleaning up", async () => {
    await activeOn(YESTERDAY);
    for (let ms = NOW.getTime(); ms <= night("2027-01-30").getTime(); ms += 86_400_000) {
      await run({ now: new Date(ms) });
    }
    await insert(schema.webhookDeliveries, delivery);
    await run({ now: night("2027-01-31") });
    expect(await count(schema.webhookDeliveries)).toBe(0);
    expect(log).toEqual([]);
  });

  // Not what anybody wants, but what the check of the last 14 days cannot prevent.
  test("a clock 18 months ahead: the first night deletes nothing, the second one everything", async () => {
    await activeOn(YESTERDAY);
    await add(sync(at(OLD)), sync(at(YESTERDAY)));
    await insert(schema.webhookDeliveries, delivery);
    await run({ now: night("2028-06-29") });
    expect(await count(usageEvents)).toBe(3);
    expect(await count(schema.webhookDeliveries)).toBe(1);

    await activeOn("2028-06-29");
    await run({ now: night("2028-06-30") });
    expect(await count(usageEvents)).toBe(1);
    expect(await count(schema.webhookDeliveries)).toBe(0);
    expect((await stats())[YESTERDAY]).toBeUndefined();
  });
});

describe("two runs at once", () => {
  test.each([
    ["store the same totals", usageDailyStats],
    ["delete the same raw events", usageEvents],
  ])("both %s", async (_case, table) => {
    await activeOn(YESTERDAY);
    await add(sync(at(YESTERDAY)), sync(at(OLD)), sync(at(OLD)), sync(at("2026-12-11")));
    await addStats(stat("2026-12-11", "totals_done"));

    // Both have added up the same events when they come to the table that is locked.
    const runs = await database.owner.transaction(async (barrier) => {
      await barrier.execute(sql`lock table ${table} in share mode`);
      const started = [track(run()), track(run())];
      await vi.waitUntil(
        async () => {
          const { rows } = await database.owner.execute(sql`
            select 1 from pg_locks where not granted and relation = ${getTableConfig(table).name}::regclass`);
          return rows.length === 2;
        },
        { timeout: 30_000, interval: 10 },
      );
      return started;
    });

    for (const { settled } of runs) {
      expect(await settled).toEqual({ status: "fulfilled", value: undefined });
    }
    expect(await stats()).toMatchObject({
      [OLD]: { sync_completed_scheduled: 2, totals_done: 1 },
      "2026-12-11": { sync_completed_scheduled: 1, totals_done: 1 },
      [YESTERDAY]: { sync_completed_scheduled: 1, totals_done: 1 },
    });
    expect(await count(usageEvents, isSync)).toBe(1);
  });
});
