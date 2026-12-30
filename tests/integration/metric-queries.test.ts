import { readFileSync } from "node:fs";
import type { PoolClient, QueryConfig } from "pg";
import { describe, expect, test } from "vitest";
import {
  activityItems,
  apps,
  githubUsers,
  ownerProfile,
  syncPauses,
  syncRuns,
  usageDailyStats,
  usageEvents,
} from "@/platform/db/schema";
import { setupPostgres, type TestDatabase } from "./support/postgres";
import { newApp, present } from "./support/schema";

/*
 * Runs the queries of the document itself, so that the document cannot say something else than what is
 * tested. Every expected value is worked out by hand and is the text that psql shows.
 */

const DOCUMENT = "docs/operations/metrics.md";
/** The rows of the metric table in PRD §6, as R-043 lists them. */
const METRICS = [
  "Activation",
  "Overview performance",
  "Data freshness",
  "On-demand refresh speed",
  "Maintainer responsiveness",
  "Habit",
  "Rate-limit health",
  "Sync reliability",
];
/** A Wednesday. Its week began on Monday, 14 December. */
const NOW = new Date("2026-12-16T10:30:00.000Z");
const SECOND = 1_000;
const HOUR = 3_600 * SECOND;
const DAY = 24 * HOUR;

type Event = typeof usageEvents.$inferInsert;
type Item = Partial<typeof activityItems.$inferInsert>;

const postgres = setupPostgres();

/** The statements in the section of each metric. */
function queriesOf(metric: string): readonly string[] {
  const section = readFileSync(DOCUMENT, "utf8")
    .split(/^## /m)
    .find((text) => text.startsWith(`${metric}\n`));
  return [...present(section).matchAll(/^```sql\n(.*?)^```$/gms)].map(([, text]) => present(text));
}

const before = (ms: number, from = NOW) => new Date(from.getTime() - ms);
const event = (name: Event["event"], occurredAt: Date | string, fields: Event["fields"] = {}) => ({
  event: name,
  occurredAt: new Date(occurredAt),
  fields,
});
const sync = (at: Date | string, trigger: string, name: Event["event"], seconds = 1) =>
  event(name, at, { trigger, duration_ms: seconds * SECOND });
const stats = (day: string, values: Partial<Record<string, number>>) =>
  Object.entries(values).map(
    ([metric, value]) => ({ day, metric, value }) as typeof usageDailyStats.$inferInsert,
  );

/**
 * Runs a query as the owner of the instance would: with the runtime role, in a transaction that may only
 * read. The session has a time zone far from UTC, and `now()` answers the time of `setUp`.
 */
async function run({ app }: TestDatabase, query: string): Promise<Record<string, unknown>[]> {
  const client = await app.$client.connect();
  try {
    await client.query("begin transaction read only");
    await client.query("set local timezone to 'Pacific/Kiritimati'");
    await client.query("set local search_path to test_clock, pg_catalog, public");
    return await asText(client, query);
  } finally {
    await client.query("rollback");
    client.release();
  }
}

async function asText(client: PoolClient, text: string): Promise<Record<string, unknown>[]> {
  const config: QueryConfig = { text, types: { getTypeParser: () => (value: string) => value } };
  return (await client.query<Record<string, unknown>>(config)).rows;
}

async function setUp(now = NOW) {
  const database = await postgres.createDatabase();
  // Before `pg_catalog` in the search path, so the queries find this clock first.
  await database.owner.$client.query(`
    create schema test_clock;
    create function test_clock.now() returns timestamptz language sql stable
      as $$ select '${now.toISOString()}'::timestamptz $$;
    grant usage on schema test_clock to public`);
  return {
    app: database.app,
    addEvents: (events: Event[]) => database.app.insert(usageEvents).values(events),
    addStats: (...rows: (typeof usageDailyStats.$inferInsert)[]) =>
      database.app.insert(usageDailyStats).values(rows),
    results: async (metric: string) => {
      const results: Record<string, unknown>[][] = [];
      for (const query of queriesOf(metric)) results.push(await run(database, query));
      return results;
    },
  };
}

test("the document has a section with a query for each metric, and no other query", () => {
  const all = [...readFileSync(DOCUMENT, "utf8").matchAll(/^ *(?:`{3,}|~{3,}) *sql\b/gim)];
  const counts = METRICS.map((metric) => queriesOf(metric).length);
  expect(counts).toEqual([1, 1, 1, 2, 1, 1, 1, 1]);
  expect(all).toHaveLength(9);
});

test("Activation: from the connection to the end of the first import", async () => {
  const world = await setUp();
  const imported = (at: string, count: number, failed: number) =>
    event("import_completed", at, { repo_count: count, failed_count: failed, duration_ms: 1 });
  await world.addEvents([
    imported("2026-12-01T09:00:00Z", 1, 0),
    event("github_connected", "2026-12-01T10:00:00Z"),
    imported("2026-12-01T10:01:35Z", 87, 2),
    event("github_connected", "2026-12-03T10:00:00Z"),
    imported("2026-12-03T10:00:10Z", 5, 0),
  ]);
  expect(await world.results("Activation")).toEqual([
    [{ connected_at_utc: "2026-12-01 10:00:00", seconds: "95.0", repositories: "87", failed: "2" }],
  ]);
});

test("Overview performance: 75% of the views with 50 apps or more", async () => {
  const world = await setUp();
  const view = (age: number, appCount: number, renderMs: number) =>
    event("overview_viewed", before(age), { app_count: appCount, render_ms: renderMs });
  await world.addEvents([
    view(0, 50, 1_000),
    view(DAY, 60, 1_200),
    view(2 * DAY, 200, 1_600),
    view(30 * DAY - SECOND, 51, 2_400),
    view(DAY, 49, 9_000),
    view(30 * DAY + SECOND, 60, 9_000),
  ]);
  // A quarter of the way from 1.6 to 2.4.
  expect(await world.results("Overview performance")).toEqual([
    [{ views: "4", p75_seconds: "1.80" }],
  ]);
});

test("Data freshness: all four values and the minutes of each kind of pause", async () => {
  const world = await setUp();
  const checks = (
    all: number,
    passed: number,
    passedRaw: number,
    inLimit: number,
    healthy: number,
  ) => ({
    freshness_checks: all,
    freshness_passed: passed,
    freshness_passed_raw: passedRaw,
    freshness_checks_in_limit: inLimit,
    freshness_healthy_passed: healthy,
  });
  await world.addStats(
    ...stats("2026-12-16", checks(400, 350, 300, 300, 298)),
    ...stats("2026-11-17", checks(600, 550, 550, 500, 498)),
    // The day before the period.
    ...stats("2026-11-16", checks(1_440, 0, 0, 1_440, 0)),
  );
  const pause = (kind: typeof syncPauses.$inferInsert.kind, from: string, until?: string) => ({
    kind,
    startedAt: new Date(from),
    endedAt: until === undefined ? null : new Date(until),
  });
  await world.app.insert(syncPauses).values([
    pause("worker_stop", "2026-11-10T00:00:00Z", "2026-11-10T09:00:00Z"),
    // 20 of these 30 minutes are in the period.
    pause("worker_stop", "2026-11-16T23:50:00Z", "2026-11-17T00:20:00Z"),
    pause("outage", "2026-12-01T10:00:00Z", "2026-12-01T10:30:00Z"),
    pause("outage", "2026-12-01T10:20:00Z", "2026-12-01T10:40:00Z"),
    pause("outage_partial", "2026-12-01T10:30:00Z", "2026-12-01T11:00:00Z"),
    pause("rate_limit", "2026-12-16T10:15:00Z"),
  ]);
  expect(await world.results("Data freshness")).toEqual([
    [
      {
        checks: "1000",
        main_percent: "99.50",
        left_out_percent: "20.00",
        strict_percent: "90.00",
        raw_percent: "85.00",
        worker_stop_minutes: "20",
        outage_minutes: "40",
        outage_partial_minutes: "30",
        rate_limit_minutes: "15",
      },
    ],
  ]);
});

test("On-demand refresh speed: every manual sync, and the refreshes of one app", async () => {
  const world = await setUp();
  const old = before(30 * DAY + SECOND);
  await world.addEvents([
    ...Array.from({ length: 21 }, (_, index) =>
      sync(before(index * DAY), "manual", "sync_completed", index + 1),
    ),
    sync(NOW, "scheduled", "sync_completed", 900),
    sync(NOW, "manual", "sync_failed", 900),
    sync(old, "manual", "sync_completed", 900),
  ]);
  const refresh = (seconds: number, more: Partial<typeof syncRuns.$inferInsert> = {}) => {
    const finishedAt = more.finishedAt ?? before(DAY);
    const startedAt = before(seconds * SECOND, finishedAt);
    const run = { trigger: "manual", scope: "app", status: "completed" } as const;
    return { ...run, total: 1, succeeded: 1, finishedAt, startedAt, ...more };
  };
  await world.app
    .insert(syncRuns)
    .values([
      refresh(10),
      refresh(20),
      refresh(30, { finishedAt: before(14 * DAY - SECOND) }),
      refresh(900, { finishedAt: before(14 * DAY + SECOND) }),
      refresh(900, { scope: "all" }),
      refresh(900, { trigger: "webhook" }),
      refresh(900, { succeeded: 0, failed: 1 }),
      refresh(900, { status: "stopped" }),
    ]);
  expect(await world.results("On-demand refresh speed")).toEqual([
    [{ syncs: "21", p95_seconds: "20.00" }],
    // 90% of the way from 20 to 30.
    [{ refreshes: "3", p95_seconds: "29.00" }],
  ]);
});

test("Maintainer responsiveness: the median of the last 30 days and of the 30 days before", async () => {
  const world = await setUp();
  const [visible, hidden] = await world.app
    .insert(apps)
    .values([newApp(), newApp({ visibility: "hidden", hiddenAt: NOW })])
    .returning({ id: apps.id });
  const [owner, visitor, bot] = [1, 2, 3];
  await world.app.insert(githubUsers).values(
    [owner, visitor, bot].map((id) => ({
      githubUserId: id,
      login: `u-${id}`,
      isBot: id === bot,
    })),
  );
  await world.app.insert(ownerProfile).values({ githubUserId: owner, login: "u-1" });
  let number = 0;
  const answered = (hours: number, answeredAt: Date | null, more: Item = {}) => ({
    appId: present(visible).id,
    kind: "issue" as const,
    number: ++number,
    title: "title",
    authorId: visitor,
    state: "open" as const,
    openedAt: before(hours * HOUR, answeredAt ?? NOW),
    firstOwnerResponseAt: answeredAt,
    lastActivityAt: NOW,
    url: "https://github.com/a/b/issues/1",
    ...more,
  });
  const lately = before(DAY);
  const earlier = before(31 * DAY);
  const pullRequest = { kind: "pull_request" } as const;
  await world.app.insert(activityItems).values([
    answered(2, NOW),
    // The account of the author was deleted.
    answered(10, before(30 * DAY - SECOND), { authorId: null }),
    // Ready for 31 hours, and open for longer.
    answered(500, lately, { ...pullRequest, readyAt: before(31 * HOUR, lately) }),
    // Answered as a draft, so it counts from the start.
    answered(50, lately, { ...pullRequest, readyAt: NOW }),
    answered(400, lately, { state: "closed" }),
    answered(10, before(30 * DAY + SECOND)),
    answered(20, earlier),
    // What does not count.
    answered(900, before(60 * DAY + SECOND)),
    answered(900, lately, { authorId: owner }),
    answered(901, lately, { authorId: bot }),
    answered(902, lately, { appId: present(hidden).id }),
    answered(903, null),
  ]);
  expect(await world.results("Maintainer responsiveness")).toEqual([
    [{ answered: "5", median_hours: "31.0", answered_before: "2", median_hours_before: "15.0" }],
  ]);
});

test("Habit: the days of each week, from Monday to Sunday in UTC", async () => {
  const world = await setUp();
  const signIn = (at: string) => event("session_started", at);
  await world.addEvents([
    signIn("2026-12-14T00:00:00Z"),
    event("inbox_item_opened", "2026-12-15T12:00:00Z", { kind: "issue" }),
    signIn("2026-12-13T23:59:59Z"),
    signIn("2026-12-09T08:00:00Z"),
    signIn("2026-12-09T09:00:00Z"),
    // The worker works without the owner.
    sync("2026-12-02T12:00:00Z", "scheduled", "sync_completed"),
    event("overview_viewed", "2026-11-24T12:00:00Z", { app_count: 3, render_ms: 1 }),
    signIn("2026-11-16T00:00:00Z"),
    signIn("2026-11-15T23:59:59Z"),
  ]);
  const week = (start: string, signInDays: string, activeDays: string) => ({
    week_start: start,
    sign_in_days: signInDays,
    days_with_any_action: activeDays,
  });
  expect(await world.results("Habit")).toEqual([
    [
      week("2026-12-14", "1", "2"),
      week("2026-12-07", "2", "2"),
      week("2026-11-30", "0", "0"),
      week("2026-11-23", "0", "1"),
      week("2026-11-16", "1", "1"),
    ],
  ]);
});

test("Rate-limit health: the peak of the totals and of the samples, and the secondary hits", async () => {
  const world = await setUp();
  const hit = (at: string, kind: string) => event("rate_limit_hit", at, { resource: "rest", kind });
  const sample = (at: string, resource: string, remaining: number) =>
    event("rate_limit_sampled", at, { resource, remaining, limit: 5_000 });
  await world.addStats(
    ...stats("2026-12-10", { budget_share_peak: 0.31, totals_done: 1 }),
    ...stats("2026-11-17", { budget_share_peak: 0.2, totals_done: 1 }),
    ...stats("2026-11-16", { budget_share_peak: 0.9, totals_done: 1 }),
  );
  await world.addEvents([
    hit("2026-12-16T09:00:00Z", "secondary"),
    hit("2026-11-17T00:00:00Z", "secondary"),
    hit("2026-12-16T09:00:00Z", "primary"),
    hit("2026-11-16T23:59:59Z", "secondary"),
    sample("2026-12-16T09:00:00Z", "rest", 4_000),
    sample("2026-11-16T23:59:59Z", "rest", 0),
  ]);
  expect(await world.results("Rate-limit health")).toEqual([
    [{ peak_percent: "31.00", secondary_hits: "2" }],
  ]);
  await world.addEvents([sample("2026-12-16T10:00:00Z", "graphql", 2_900)]);
  expect(await world.results("Rate-limit health")).toEqual([
    [{ peak_percent: "42.00", secondary_hits: "2" }],
  ]);
});

test("Sync reliability: each sync counts once, from the totals or from its event", async () => {
  const world = await setUp();
  const times = (count: number, make: () => Event) => Array.from({ length: count }, make);
  await world.addStats(
    // 200 syncs, 4 of them failed.
    ...stats("2026-12-08", {
      sync_completed_scheduled: 150,
      sync_completed_webhook: 40,
      sync_completed_import: 5,
      sync_completed_manual: 1,
      sync_failed_scheduled: 3,
      sync_failed_manual: 1,
      budget_share_peak: 0.4,
      totals_done: 1,
    }),
    // A day without totals, because its night was missed.
    ...stats("2026-12-09", { freshness_checks: 1_440 }),
  );
  await world.addEvents([
    // In the totals already.
    ...times(3, () => sync("2026-12-08T12:00:00Z", "scheduled", "sync_failed")),
    sync("2026-12-09T12:00:00Z", "scheduled", "sync_completed"),
    sync("2026-12-13T23:59:59Z", "scheduled", "sync_failed"),
    sync("2026-12-14T00:00:00Z", "scheduled", "sync_completed"),
    ...times(2, () => sync(NOW, "webhook", "sync_completed")),
    sync(NOW, "manual", "sync_failed"),
    sync("2026-11-15T23:59:59Z", "scheduled", "sync_failed"),
  ]);
  const week = (start: string, syncs: string, failed: string, percent: string | null) => ({
    week_start: start,
    syncs,
    failed,
    failed_percent: percent,
  });
  expect(await world.results("Sync reliability")).toEqual([
    [
      week("2026-12-14", "4", "1", "25.00"),
      // 5 of 202.
      week("2026-12-07", "202", "5", "2.48"),
      week("2026-11-30", "0", "0", null),
      week("2026-11-23", "0", "0", null),
      week("2026-11-16", "0", "0", null),
    ],
  ]);
});

test.for(["Habit", "Sync reliability"])(
  "%s: a Sunday belongs to its week in UTC, although it is Monday in the time zone of the session",
  async (metric) => {
    const world = await setUp(new Date("2026-12-20T10:30:00.000Z"));
    const [weeks] = await world.results(metric);
    expect(present(weeks).map((week) => week.week_start)).toEqual([
      "2026-12-14",
      "2026-12-07",
      "2026-11-30",
      "2026-11-23",
      "2026-11-16",
    ]);
  },
);

describe("on an empty instance", () => {
  const WEEKS = ["2026-12-14", "2026-12-07", "2026-11-30", "2026-11-23", "2026-11-16"];
  test.each<[string, Record<string, unknown>[][]]>([
    ["Activation", [[]]],
    ["Overview performance", [[{ views: "0", p75_seconds: null }]]],
    [
      "Data freshness",
      [
        [
          {
            checks: "0",
            main_percent: null,
            left_out_percent: null,
            strict_percent: null,
            raw_percent: null,
            worker_stop_minutes: "0",
            outage_minutes: "0",
            outage_partial_minutes: "0",
            rate_limit_minutes: "0",
          },
        ],
      ],
    ],
    [
      "On-demand refresh speed",
      [[{ syncs: "0", p95_seconds: null }], [{ refreshes: "0", p95_seconds: null }]],
    ],
    [
      "Maintainer responsiveness",
      [[{ answered: "0", median_hours: null, answered_before: "0", median_hours_before: null }]],
    ],
    [
      "Habit",
      [WEEKS.map((start) => ({ week_start: start, sign_in_days: "0", days_with_any_action: "0" }))],
    ],
    ["Rate-limit health", [[{ peak_percent: null, secondary_hits: "0" }]]],
    [
      "Sync reliability",
      [
        WEEKS.map((start) => ({
          week_start: start,
          syncs: "0",
          failed: "0",
          failed_percent: null,
        })),
      ],
    ],
  ])("%s says that there is nothing", async (metric, expected) => {
    expect(await (await setUp()).results(metric)).toEqual(expected);
  });
});
