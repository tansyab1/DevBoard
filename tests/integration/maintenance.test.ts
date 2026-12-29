import { asc, eq, lt, sql, type SQL } from "drizzle-orm";
import type { PgTable } from "drizzle-orm/pg-core";
import { beforeEach, describe, expect, test } from "vitest";
import type { Database } from "@/platform/db";
import { deleteWithLock, writeWithLock } from "@/platform/db/instance-lock";
import { MIGRATION_NAMES } from "@/platform/db/migration-names";
import { applyMigrations, rollbackLastMigration } from "@/platform/db/migrator";
import * as schema from "@/platform/db/schema";
import { JOBS, type Jobs } from "@/platform/jobs";
import { createLogger } from "@/platform/logging";
import { createFactories, type AppRow, type ItemRow } from "@/tests/factories";
import {
  backendOf,
  deleteEverything,
  deletionFirst,
  track,
  waitBehind,
  writerFirst,
} from "@/tests/support/deletion-race";
import type { WorkerContext } from "@/worker/context";
import {
  isMaintenanceDue,
  maintenance,
  runMaintenance,
  type MaintenanceRun,
} from "@/worker/handlers/maintenance";
import { registerQueues } from "@/worker/register";
import { activeInstance, inLock, jobRows, LOCK, start } from "./support/jobs";
import { setupPostgres, type TestDatabase } from "./support/postgres";
import { answer, CHECK, copyMigrations } from "./support/schema";

const { usageDailyStats, usageEvents } = schema;
type Stat = typeof usageDailyStats.$inferSelect;
type EventRow = typeof usageEvents.$inferInsert;

/** 03:30 UTC, as the schedule says. Every limit below is counted from here. */
const NOW = new Date("2026-12-29T03:30:00.000Z");
const YESTERDAY = "2026-12-28";
const DAY_MS = 86_400_000;
const before = (ms: number, from = NOW) => new Date(from.getTime() - ms);
const daysAgo = (days: number, extraMs = 0) => before(days * DAY_MS + extraMs);
const at = (day: string, time = "12:00:00.000") => new Date(`${day}T${time}Z`);

const EMPTY_DAY = {
  sync_completed_scheduled: 0,
  sync_completed_manual: 0,
  sync_completed_webhook: 0,
  sync_completed_import: 0,
  sync_failed_scheduled: 0,
  sync_failed_manual: 0,
  sync_failed_webhook: 0,
  sync_failed_import: 0,
  budget_share_peak: 0,
  totals_done: 1,
};

const postgres = setupPostgres();
let database: TestDatabase;
let db: Database;
let log: Record<string, unknown>[];
let make: ReturnType<typeof createFactories>;

beforeEach(async () => {
  database = await activeInstance(postgres);
  db = database.app;
  log = [];
  make = createFactories({ now: NOW });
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
const sync = (
  occurredAt: Date,
  trigger = "scheduled",
  event: EventRow["event"] = "sync_completed",
) => ({ event, occurredAt, fields: { trigger, duration_ms: 1 } }) satisfies EventRow;
const sample = (occurredAt: Date, remaining: number | string, limit = 5_000): EventRow => ({
  event: "rate_limit_sampled",
  occurredAt,
  fields: { resource: "rest", remaining, limit },
});
/** Shows that the clock is right: the instance was at work the day before. */
const wasActiveYesterday = () => add({ event: "session_started", occurredAt: at(YESTERDAY) });

const eventTimes = async (where?: SQL) => {
  const found = await db
    .select({ at: usageEvents.occurredAt })
    .from(usageEvents)
    .where(where)
    .orderBy(asc(usageEvents.occurredAt));
  return found.map((row) => row.at.toISOString());
};
const isSync = sql`${usageEvents.event} <> 'session_started'`;
async function stats(): Promise<Record<string, Record<string, number>>> {
  const found = await db.select().from(usageDailyStats).orderBy(asc(usageDailyStats.day));
  const days: Record<string, Record<string, number>> = {};
  for (const { day, metric, value } of found) days[day] = { ...days[day], [metric]: value };
  return days;
}
const stat = (day: string, metric: Stat["metric"], value = 1): Stat => ({ day, metric, value });
const addStats = (...rows: Stat[]) => database.owner.insert(usageDailyStats).values(rows);

/** Every row of every table with its version, so that a row that was written again shows too. */
async function everything(): Promise<string[]> {
  const { rows: tables } = await database.owner.execute<{ name: string }>(
    sql`select relname as name from pg_class where relnamespace = 'public'::regnamespace and relkind = 'r' order by 1`,
  );
  const found: string[] = [];
  for (const { name } of tables) {
    const { rows } = await database.owner.execute<{ line: string }>(
      sql`select concat_ws(' ', ${name}::text, t.xmin, t.ctid, t::text) as line from ${sql.identifier(name)} t order by 1`,
    );
    found.push(...rows.map(({ line }) => line));
  }
  return found;
}
async function changesNothing(options?: Partial<MaintenanceRun>): Promise<void> {
  const original = await everything();
  await run(options);
  expect(await everything()).toEqual(original);
}

describe("totals", () => {
  test("freshness rows do not count as totals", async () => {
    await addStats(
      stat(YESTERDAY, "freshness_checks", 1440),
      stat(YESTERDAY, "freshness_passed", 9),
    );
    await add(
      sync(at(YESTERDAY)),
      sync(at(YESTERDAY, "13:00:00.000")),
      sync(at(YESTERDAY), "manual"),
      sync(at(YESTERDAY), "webhook", "sync_failed"),
      sync(at(YESTERDAY), "import", "sync_failed"),
      sample(at(YESTERDAY), 4_000),
      sample(at(YESTERDAY), 2_500),
      sample(at(YESTERDAY), 9, 0),
    );

    await run();

    expect(await stats()).toEqual({
      [YESTERDAY]: {
        ...EMPTY_DAY,
        freshness_checks: 1440,
        freshness_passed: 9,
        sync_completed_scheduled: 2,
        sync_completed_manual: 1,
        sync_failed_webhook: 1,
        sync_failed_import: 1,
        budget_share_peak: 0.5,
      },
    });
    expect(await eventTimes()).toHaveLength(8);
  });

  test("raw events stay without totals_done", async () => {
    await wasActiveYesterday();
    const old = daysAgo(15);
    // The database takes any fields. This one cannot be added up, so the totals of its day fail.
    await add(sync(old), sample(old, "many"), sync(daysAgo(16)));

    await expect(run()).rejects.toThrow("internal_error");

    expect(await eventTimes(isSync)).toEqual([old.toISOString(), old.toISOString()]);
    const totals = await stats();
    expect(totals["2026-12-14"]).toBeUndefined();
    expect(totals["2026-12-13"]).toEqual({ ...EMPTY_DAY, sync_completed_scheduled: 1 });
    expect(totals[YESTERDAY]).toEqual(EMPTY_DAY);

    await database.owner
      .update(usageEvents)
      .set({ fields: { remaining: 1_000, limit: 5_000 } })
      .where(eq(usageEvents.event, "rate_limit_sampled"));
    await run();

    expect((await stats())["2026-12-14"]).toEqual({
      ...EMPTY_DAY,
      sync_completed_scheduled: 1,
      budget_share_peak: 0.8,
    });
    expect(await eventTimes(isSync)).toEqual([]);
  });

  test("totals and totals_done are one transaction", async () => {
    const old = "2026-12-10";
    await addStats(stat(old, "sync_completed_scheduled"), stat(old, "budget_share_peak", 0));
    await add(sync(at(YESTERDAY)), sync(at(old)));
    await database.owner.execute(
      sql`alter table usage_daily_stats add constraint refuse check (metric <> 'totals_done')`,
    );
    await expect(run()).rejects.toThrow("internal_error");
    expect(await stats()).toEqual({ [old]: { sync_completed_scheduled: 1, budget_share_peak: 0 } });
    // Its total is right, but nothing says that the day is finished.
    expect(await eventTimes()).toHaveLength(2);

    await database.owner.execute(sql`alter table usage_daily_stats drop constraint refuse`);
    await run();
    const { rows } = await db.execute(
      sql`select count(distinct xmin::text)::int as writers, count(*)::int as rows from usage_daily_stats where day = ${YESTERDAY}`,
    );
    expect(rows).toEqual([{ writers: 1, rows: 10 }]);
  });

  test("3 missed nights", async () => {
    await addStats(stat("2026-12-25", "totals_done"));
    await add(sync(at("2026-12-26")), sync(at("2026-12-27")), sync(at("2026-12-27"), "manual"));

    await run();

    const { "2026-12-25": known, ...missed } = await stats();
    expect(known).toEqual({ totals_done: 1 });
    expect(missed).toEqual({
      "2026-12-26": { ...EMPTY_DAY, sync_completed_scheduled: 1 },
      "2026-12-27": { ...EMPTY_DAY, sync_completed_scheduled: 1, sync_completed_manual: 1 },
      [YESTERDAY]: EMPTY_DAY,
    });
    await changesNothing();
  });

  test("a second run changes nothing", async () => {
    await wasActiveYesterday();
    await add(sync(daysAgo(20)), sync(daysAgo(3)), sample(daysAgo(3), 10));
    await run();
    expect(await eventTimes(isSync)).toHaveLength(2);
    await changesNothing();
  });

  test("a day without events gets totals of 0, and a day before the first record gets none", async () => {
    await add({ event: "session_started", occurredAt: at("2026-12-26") });
    await run();
    expect(await stats()).toEqual({
      "2026-12-26": EMPTY_DAY,
      "2026-12-27": EMPTY_DAY,
      [YESTERDAY]: EMPTY_DAY,
    });
  });

  test("a total that is stored is never lowered, also after a rollback of the migration", async () => {
    await wasActiveYesterday();
    // Its raw events are gone, and so is `totals_done`.
    await addStats(stat("2026-12-10", "sync_completed_scheduled", 900));
    await run();
    expect((await stats())["2026-12-10"]).toEqual({ ...EMPTY_DAY, sync_completed_scheduled: 900 });
  });
});

describe("a clock that is wrong", () => {
  const fill = async () => {
    await database.owner
      .insert(schema.syncRuns)
      .values(make.syncRun({ startedAt: daysAgo(3), finishedAt: daysAgo(3) }));
    await add(sync(daysAgo(20)), sync(daysAgo(3)), { event: "session_started", occurredAt: NOW });
    await addStats(stat("2026-12-08", "freshness_checks"), stat("2026-12-26", "totals_done"));
  };

  test.each([
    ["a year ahead", "2027-12-29T03:30:00.000Z"],
    ["50 years ahead", "2076-12-29T03:30:00.000Z"],
    // The last record is of 2026-12-29, and the 14 days before this one start on 2026-12-30.
    ["just too far ahead", "2027-01-13T00:00:00.000Z"],
    ["set back by a year", "2025-12-29T03:30:00.000Z"],
    ["set back to 1970", "1970-01-01T00:00:10.000Z"],
  ])("%s: nothing is added up and nothing is deleted", async (_case, now) => {
    await fill();
    await changesNothing({ now: new Date(now) });
    expect(log).toEqual([
      expect.objectContaining({
        level: "warn",
        msg: "maintenance deletes only expired sessions without a record of the last 14 days",
      }),
    ]);
  });

  test("without a record of the last 14 days nothing is added up and no old data is deleted, but expired sessions are", async () => {
    const long = { startedAt: daysAgo(500), finishedAt: daysAgo(500) };
    const session = (name: string, lastSeenAt: Date) => ({
      tokenHash: name.repeat(64),
      lastSeenAt,
      absoluteExpiresAt: at("2027-01-01"),
    });
    await database.owner.insert(schema.syncRuns).values(make.syncRun(long));
    await database.owner
      .insert(schema.syncPauses)
      .values({ kind: "outage", startedAt: daysAgo(500), endedAt: daysAgo(500) });
    await manyDeliveries();
    await add(sync(daysAgo(20)));
    await database.owner
      .insert(schema.sessions)
      .values([session("a", daysAgo(8)), session("b", daysAgo(1))]);
    const original = await everything();

    await run();

    const expired = original.filter((line) => line.includes("a".repeat(64)));
    expect(expired).toHaveLength(1);
    expect(await everything()).toEqual(original.filter((line) => line !== expired[0]));
  });

  test("the first moment that is not too far ahead", async () => {
    await fill();
    await run({ now: new Date("2027-01-12T23:59:59.999Z") });
    expect((await stats())["2027-01-11"]).toEqual(EMPTY_DAY);
    expect((await stats())["2027-01-12"]).toBeUndefined();
  });
});

describe("one test per retention period", () => {
  beforeEach(wasActiveYesterday);
  /** 13 calendar months before `NOW`. */
  const MONTHS_13 = new Date("2025-11-29T03:30:00.000Z");
  const insert = (table: PgTable, ...rows: object[]) => database.owner.insert(table).values(rows);

  test("raw high-volume events: 14 days", async () => {
    const [last, first] = [daysAgo(14), daysAgo(14, 1)];
    for (const event of ["sync_completed", "sync_failed"] as const) {
      await add(sync(last, "scheduled", event), sync(first, "scheduled", event));
      await add(sync(first, "webhook", event), sync(first, "import", event));
      await add(sync(first, "manual", event));
    }
    await add(sample(last, 1), sample(first, 1));

    await run();

    const left = await db.select().from(usageEvents).where(isSync);
    const lines = left.map(
      ({ event, occurredAt, fields }) =>
        `${event} ${fields.trigger ?? ""} ${occurredAt.toISOString()}`,
    );
    expect(lines.toSorted()).toEqual([
      `rate_limit_sampled  ${last.toISOString()}`,
      `sync_completed manual ${first.toISOString()}`,
      `sync_completed scheduled ${last.toISOString()}`,
      `sync_failed manual ${first.toISOString()}`,
      `sync_failed scheduled ${last.toISOString()}`,
    ]);
    // A day whose raw events are partly gone keeps its totals.
    expect((await stats())["2026-12-15"]).toMatchObject({
      sync_completed_scheduled: 2,
      sync_failed_import: 1,
    });
  });

  test("low-volume events and manual refreshes: 13 months", async () => {
    const high = ["sync_completed", "sync_failed", "rate_limit_sampled"];
    const low = usageEvents.event.enumValues.filter((name) => !high.includes(name));
    expect(low).toHaveLength(6);
    const pairs = [MONTHS_13, before(1, MONTHS_13)].flatMap((occurredAt) => [
      ...low.map((event) => ({ event, occurredAt })),
      sync(occurredAt, "manual"),
      sync(occurredAt, "manual", "sync_failed"),
    ]);
    await add(...pairs);

    await run();

    const times = await eventTimes(sql`${usageEvents.occurredAt} < ${daysAgo(30)}`);
    expect(times).toEqual(Array(8).fill(MONTHS_13.toISOString()));
  });

  test("daily totals: 13 months, and the day of the limit stays as a whole", async () => {
    await addStats(
      stat("2025-11-28", "totals_done"),
      stat("2025-11-28", "freshness_checks"),
      stat("2025-11-29", "totals_done"),
      stat("2025-11-29", "freshness_checks"),
    );
    await run();
    const days = Object.entries(await stats());
    expect(days[0]).toEqual(["2025-11-29", { totals_done: 1, freshness_checks: 1 }]);
    // 30 November 2025 to 28 December 2026 were missing.
    expect(days).toHaveLength(395);
  });

  test("sessions: 7 days without use, 30 days in all", async () => {
    const hash = (name: string) => name.repeat(64);
    const session = (name: string, lastSeenAt: Date, absoluteExpiresAt: Date) => ({
      tokenHash: hash(name),
      createdAt: daysAgo(29),
      lastSeenAt,
      absoluteExpiresAt,
    });
    const later = new Date(NOW.getTime() + 1);
    // At the limit itself, `isSessionActive()` refuses a session.
    await insert(
      schema.sessions,
      session("a", daysAgo(7, -1), later),
      session("b", daysAgo(7), later),
      session("c", NOW, NOW),
    );
    await run();
    const left = await db.select({ hash: schema.sessions.tokenHash }).from(schema.sessions);
    expect(left).toEqual([{ hash: hash("a") }]);
  });

  test("closed issues and pull requests: 100 days, unless among the 10 with the latest activity", async () => {
    const [full, small] = [make.app(), make.app()];
    await insert(schema.apps, full, small);
    const items = (app: AppRow, amount: number, values: Partial<ItemRow>) =>
      Array.from({ length: amount }, () => make.activityItem(app, values));
    const old = { state: "closed", lastActivityAt: daysAgo(100, 1) } as const;
    const nine = items(full, 9, {});
    const [last, tied, tiedToo] = [
      make.activityItem(full, { state: "closed", lastActivityAt: daysAgo(100) }),
      make.activityItem(full, old),
      make.activityItem(full, { ...old, state: "merged", kind: "issue" }),
    ];
    const open = make.activityItem(full, { lastActivityAt: daysAgo(500) });
    // Another kind has its own 10.
    const pulls = items(full, 10, { ...old, kind: "pull_request", state: "merged" });
    const olderPull = make.activityItem(full, {
      ...old,
      kind: "pull_request",
      lastActivityAt: daysAgo(101),
    });
    const alone = items(small, 10, { ...old, lastActivityAt: daysAgo(900) });
    const kept = [...nine, last, open, ...pulls, ...alone];
    await insert(schema.activityItems, ...kept, tied, tiedToo, olderPull);
    await insert(schema.inboxDismissals, make.inboxDismissal(tied), make.inboxDismissal(last));

    await run();

    const left = await db.select({ id: schema.activityItems.id }).from(schema.activityItems);
    expect(left.map(({ id }) => id).toSorted()).toEqual(kept.map(({ id }) => id).toSorted());
    const dismissals = await db.select().from(schema.inboxDismissals);
    expect(dismissals.map(({ itemId }) => itemId)).toEqual([last.id]);
  });

  test("closed items with the same activity as the 10th stay", async () => {
    const app = make.app();
    await insert(schema.apps, app);
    const same = { state: "closed", lastActivityAt: daysAgo(200) } as const;
    await insert(
      schema.activityItems,
      ...Array.from({ length: 12 }, () => make.activityItem(app, same)),
    );
    await run();
    expect(await db.$count(schema.activityItems)).toBe(12);
  });

  test("sync runs and their items: 14 days after the end", async () => {
    const app = make.app();
    await insert(schema.apps, app);
    const [limit, over] = [daysAgo(14), daysAgo(14, 1)];
    const stays = [
      make.syncRun({ startedAt: daysAgo(15), finishedAt: limit }),
      make.syncRun({ status: "completed", startedAt: limit, finishedAt: null }),
      make.syncRun({ status: "running", startedAt: daysAgo(90), finishedAt: null }),
      make.syncRun({ status: "queued", startedAt: daysAgo(90), finishedAt: null }),
    ];
    const goes = [
      make.syncRun({ startedAt: over, finishedAt: over }),
      make.syncRun({ status: "stopped", startedAt: over, finishedAt: null }),
    ];
    await insert(schema.syncRuns, ...stays, ...goes);
    await insert(
      schema.syncRunItems,
      ...[...stays, ...goes].map((one) => make.syncRunItem(one, app)),
    );

    await run();

    const ids = stays.map(({ id }) => id).toSorted();
    const runs = await db.select({ id: schema.syncRuns.id }).from(schema.syncRuns);
    const items = await db.select({ id: schema.syncRunItems.runId }).from(schema.syncRunItems);
    expect(runs.map(({ id }) => id).toSorted()).toEqual(ids);
    expect(items.map(({ id }) => id).toSorted()).toEqual(ids);
  });

  test("webhook deliveries: 30 days", async () => {
    const delivery = (id: number, receivedAt: Date) => ({
      deliveryId: `00000000-0000-4000-8000-00000000000${String(id)}`,
      event: "push",
      receivedAt,
      outcome: "accepted",
    });
    const last = delivery(1, daysAgo(30));
    await insert(schema.webhookDeliveries, last, delivery(2, daysAgo(30, 1)));
    await run();
    expect(await db.select().from(schema.webhookDeliveries)).toEqual([last]);
  });

  test("sync pauses: 13 months after their end, and an open one stays", async () => {
    const startedAt = new Date("2024-01-01T00:00:00.000Z");
    await insert(
      schema.syncPauses,
      { kind: "outage", startedAt, endedAt: MONTHS_13 },
      { kind: "worker_stop", startedAt, endedAt: before(1, MONTHS_13) },
      { kind: "rate_limit", startedAt, endedAt: null },
    );
    await run();
    const left = await db.select({ kind: schema.syncPauses.kind }).from(schema.syncPauses);
    expect(left.map(({ kind }) => kind).toSorted()).toEqual(["outage", "rate_limit"]);
  });

  test("everything else stays for as long as its app", async () => {
    const app = make.app();
    const user = make.githubUser();
    await insert(schema.apps, app);
    await insert(schema.githubUsers, user);
    await insert(schema.metricSnapshots, make.metricSnapshot(app, { day: "2020-01-01" }));
    await insert(schema.starHistoryDays, make.starHistoryDay(app, { day: "2015-01-01" }));
    await run();
    expect(await db.$count(schema.githubUsers)).toBe(1);
    expect(await db.$count(schema.metricSnapshots)).toBe(1);
    expect(await db.$count(schema.starHistoryDays)).toBe(1);
  });
});

/** 5,001 old deliveries: one more than a batch. */
const manyDeliveries = () =>
  database.owner.execute(sql`
    insert into webhook_deliveries (delivery_id, event, received_at, outcome)
    select gen_random_uuid(), 'push', ${daysAgo(40)}::timestamptz, 'accepted' from generate_series(1, 5001)`);

describe("batches", () => {
  beforeEach(wasActiveYesterday);

  test("at most 5,000 rows go in one transaction", async () => {
    await manyDeliveries();
    const left: number[] = [];
    await run({
      write: async (...given) => {
        const result = await writeWithLock(...given);
        left.push(await db.$count(schema.webhookDeliveries));
        return result;
      },
    });
    expect([...new Set(left)]).toEqual([5001, 1, 0]);
  });

  test("a run that ends in the middle goes on at the next one", async () => {
    await manyDeliveries();
    const stop = new AbortController();
    const interrupted = run({
      signal: stop.signal,
      write: async (...given) => {
        stop.signal.throwIfAborted();
        const result = await writeWithLock(...given);
        if ((await db.$count(schema.webhookDeliveries)) === 1) stop.abort(new Error("stopped"));
        return result;
      },
    });
    await expect(interrupted).rejects.toThrow("stopped");
    expect(await db.$count(schema.webhookDeliveries)).toBe(1);

    await run();
    expect(await db.$count(schema.webhookDeliveries)).toBe(0);
  });

  test("a clean-up that fails does not stop the others", async () => {
    await manyDeliveries();
    await database.owner.insert(schema.syncPauses).values({
      kind: "outage",
      startedAt: new Date(0),
      endedAt: new Date(1),
    });
    await database.owner.execute(sql`revoke delete on webhook_deliveries from devboard_app`);
    await expect(run()).rejects.toThrow("internal_error");
    expect(await db.$count(schema.syncPauses)).toBe(0);
    expect(await db.$count(schema.webhookDeliveries)).toBe(5001);
  });

  test("a row that another transaction holds is left for the next run", async () => {
    await database.owner.insert(schema.sessions).values({
      tokenHash: "a".repeat(64),
      lastSeenAt: daysAgo(8),
      absoluteExpiresAt: NOW,
    });
    await database.owner.transaction(async (other) => {
      await other.select().from(schema.sessions).for("update");
      await run();
    });
    expect(await db.$count(schema.sessions)).toBe(1);
    await run();
    expect(await db.$count(schema.sessions)).toBe(0);
  });

  test("a purge and a batch of events do not deadlock: the batch waits for the app first", async () => {
    const app = make.app();
    await database.owner.insert(schema.apps).values(app);
    await add(...Array.from({ length: 20 }, () => ({ ...sync(daysAgo(20)), appId: app.id })));

    const { generation } = LOCK;
    const purge = await writeWithLock(db, { lock: "no key update", generation }, async (tx) => {
      await tx.select().from(schema.apps).for("update");
      const running = track(run());
      await waitBehind(database.owner, await backendOf(tx), running, "wait for the purge");
      expect(await eventTimes(isSync)).toHaveLength(20);
      await tx.delete(schema.apps);
      return { running };
    });

    if (purge.outcome === "refused") throw new Error("The purge was refused.");
    expect(await purge.value.running.settled).toEqual({ status: "fulfilled", value: undefined });
    expect(await eventTimes(isSync)).toEqual([]);
  });

  test.each([
    [
      "closed items",
      schema.activityItems,
      () => db.$count(usageDailyStats, lt(usageDailyStats.day, "2025-11-29")),
    ],
    [
      "items of a sync run",
      schema.syncRunItems,
      () => db.$count(schema.activityItems, eq(schema.activityItems.state, "closed")),
    ],
  ])("a batch of %s waits for a purge before it takes a row", async (_case, table, rowsBefore) => {
    const app = make.app();
    const old = make.syncRun({ startedAt: daysAgo(20), finishedAt: daysAgo(20) });
    const closed = { state: "closed", lastActivityAt: daysAgo(200) } as const;
    const newer = Array.from({ length: 10 }, () => make.activityItem(app));
    await database.owner.insert(schema.apps).values(app);
    await database.owner
      .insert(schema.activityItems)
      .values([make.activityItem(app, closed), ...newer]);
    await database.owner.insert(schema.syncRuns).values(old);
    await database.owner.insert(schema.syncRunItems).values(make.syncRunItem(old, app));
    await addStats(stat("2025-01-01", "totals_done"));

    const purge = (hasApp: () => void) =>
      writeWithLock(db, { lock: "no key update", generation: LOCK.generation }, async (tx) => {
        await tx.select().from(schema.apps).for("update");
        const original = await db.$count(table);
        hasApp();
        await waitBehind(database.owner, await backendOf(tx), running, "wait for the purge");
        expect(await db.$count(table)).toBe(original);
        await tx.delete(schema.apps);
      });
    let purging: ReturnType<typeof track> | undefined;
    // The steps before wait for the app too, so the purge comes when the rows of the step before are gone.
    const write: typeof writeWithLock = async (...given) => {
      if (!purging && (await rowsBefore()) === 0) {
        await new Promise<void>((resolve) => (purging = track(purge(resolve))));
      }
      return writeWithLock(...given);
    };
    const running = track(run({ write }));

    expect(await running.settled).toEqual({ status: "fulfilled", value: undefined });
    expect(await purging?.settled).toMatchObject({ status: "fulfilled" });
    expect(await db.$count(table)).toBe(0);
  });
});

describe("a deletion of all data", () => {
  beforeEach(wasActiveYesterday);

  test("totals that wait for a deletion are not written", async () => {
    const result = await deletionFirst(database, run);
    expect(result).toEqual({
      writer: { status: "fulfilled", value: undefined },
      tablesWithRows: [],
    });
  });

  test("a batch of the retention and a deletion at the same time do not deadlock", async () => {
    await manyDeliveries();
    const result = await writerFirst(database, schema.webhookDeliveries, run);
    expect(result).toEqual({
      writer: { status: "fulfilled", value: undefined },
      tablesWithRows: [],
    });
  });

  test("one in the middle ends the run, also when the owner has signed in again", async () => {
    await manyDeliveries();
    let isDeleted = false;
    await run({
      write: async (...given) => {
        const result = await writeWithLock(...given);
        if (!isDeleted && (await db.$count(schema.webhookDeliveries)) === 1) {
          isDeleted = true;
          await deleteWithLock(db, deleteEverything);
          await db.update(schema.instanceState).set({ status: "active" });
          // As old as what was deleted, but it belongs to the new data.
          await manyDeliveries();
        }
        return result;
      },
    });
    expect(isDeleted).toBe(true);
    expect(await db.$count(schema.webhookDeliveries)).toBe(5001);
    expect(await stats()).toEqual({});
  });

  test("an instance that is not set up is left alone", async () => {
    await db.update(schema.instanceState).set({ status: "unconfigured" });
    await changesNothing();
    expect(log).toEqual([]);
  });
});

test("the handler takes the time of the database", async () => {
  await database.owner.execute(
    sql`insert into usage_events (event, occurred_at) values ('session_started', now() - interval '1 day')`,
  );
  const context = { database: db, log: createLogger(() => {}) } as WorkerContext;
  const { signal } = new AbortController();
  await maintenance(context).run(null, { jobId: "", signal, write: writeWithLock });
  const { rows } = await db.execute(sql`
    select day = (now() at time zone 'UTC')::date - 1 as "isYesterday" from usage_daily_stats
    where metric = 'totals_done'`);
  expect(rows).toEqual([{ isYesterday: true }]);
});

describe("the start of the worker", () => {
  /** Queues without workers, so that a job stays as it was queued. */
  async function startWorker(jobs: Jobs): Promise<void> {
    const parts = { jobs: { ...jobs, work: () => Promise.resolve() }, database: db };
    await registerQueues(parts as unknown as WorkerContext);
  }
  const queued = async () => (await jobRows(db, "maintenance")).map(({ state }) => state);
  const queueRun = (jobs: Jobs) => inLock(db, (tx) => jobs.send(tx, JOBS.maintenance, null));

  test("a worker that never ran it queues it once", async () => {
    const { jobs } = await start(database, "web");
    await startWorker(jobs);
    await startWorker(jobs);
    expect(await queued()).toEqual(["created"]);
  });

  test("a run in progress stays the only one", async () => {
    const { jobs } = await start(database, "web");
    await queueRun(jobs);
    await database.owner.execute(
      sql`update pgboss.job set state = 'active', started_on = now() where name = 'maintenance'`,
    );
    await startWorker(jobs);
    expect(await queued()).toEqual(["active"]);
  });

  test.each([
    ["exactly 24 hours ago", sql`now() - interval '24 hours'`, false],
    ["just over 24 hours ago", sql`now() - interval '24 hours 1 microsecond'`, true],
    ["in the future, because the clock was set back", sql`now() + interval '9 days'`, false],
    ["just now, but it failed", sql`now()`, true, "failed"],
  ])("the last run was %s", async (_case, started, isDue, state = "completed") => {
    const { jobs } = await start(database, "web");
    await queueRun(jobs);
    // In one transaction, `now()` stands still.
    await database.owner.transaction(async (tx) => {
      await tx.execute(sql`
        update pgboss.job set state = ${state}::pgboss.job_state, started_on = ${started}, completed_on = now()
        where name = 'maintenance'`);
      expect(await isMaintenanceDue(tx)).toBe(isDue);
    });
  });
});

describe("migration 0006_totals_done", () => {
  const NAME = "0006_totals_done";
  const earlier = MIGRATION_NAMES.slice(0, MIGRATION_NAMES.indexOf(NAME));
  const [without, withIt] = [copyMigrations(...earlier), copyMigrations(...earlier, NAME)];
  const insert = (one: TestDatabase, metric: string) =>
    answer(one.app.insert(usageDailyStats).values(stat(YESTERDAY, metric as never)));

  test("usage_daily_stats accepts totals_done", async () => {
    expect(await insert(database, "totals_done")).toBe("accepted");
    expect(await insert(database, "totals")).toBe(CHECK);
  });

  test("up, down, up keeps every total and gives the same schema", async () => {
    const empty = await postgres.createDatabase({ migrated: false });
    const options = { connectionString: empty.ownerUrl };
    await applyMigrations(options, without);
    const original = await postgres.dumpSchema(empty);
    expect(await insert(empty, "sync_failed_import")).toBe("accepted");
    expect(await insert(empty, "totals_done")).toBe(CHECK);

    expect(await applyMigrations(options, withIt)).toEqual([NAME]);
    const first = await postgres.dumpSchema(empty);
    expect(await insert(empty, "totals_done")).toBe("accepted");

    expect(await rollbackLastMigration(options, withIt)).toBe(NAME);
    expect(await postgres.dumpSchema(empty)).toBe(original);
    const metrics = await empty.app
      .select({ metric: usageDailyStats.metric })
      .from(usageDailyStats);
    expect(metrics).toEqual([{ metric: "sync_failed_import" }]);

    await applyMigrations(options, withIt);
    expect(await postgres.dumpSchema(empty)).toBe(first);
  });
});
