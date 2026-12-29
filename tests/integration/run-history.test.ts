import { sql, type SQL } from "drizzle-orm";
import { Client } from "pg";
import { beforeEach, describe, expect, test, vi } from "vitest";
import { readSyncStatus } from "@/app/api/v1/sync-status/read-status";
import { readOverview } from "@/features/portfolio/infrastructure/overview";
import { runStore } from "@/features/sync/infrastructure/runs";
import type { Database } from "@/platform/db";
import * as schema from "@/platform/db/schema";
import { createFactories, type AppRow } from "@/tests/factories";
import { insertRows, signInOwner, writeRows } from "@/tests/factories/write";
import { setupPostgres } from "./support/postgres";
import { OWNER_ID } from "./support/web";

/*
 * Every page asks how old the data is, once a minute, and the runs of 14 days are kept. So these queries
 * start with the few runs that are active, and never with the history of each app.
 */

const NOW = new Date("2026-12-23T06:00:00Z");
const MINUTE = 60_000;
const RUN_STATUSES = ["queued", "running", "completed", "stopped"] as const;
const TRIGGERS = ["scheduled", "manual", "webhook", "import"] as const;
const ITEM_STATUSES = ["waiting", "deferred", "running", "succeeded", "failed"] as const;

const postgres = setupPostgres();
let db: Database;
let owner: Database;
let make: ReturnType<typeof createFactories>;

beforeEach(async () => {
  ({ app: db, owner } = await postgres.createDatabase());
  make = createFactories({ now: NOW });
  await signInOwner(db, make.ownerProfile({ githubUserId: OWNER_ID }));
});

const storeApps = (apps: readonly AppRow[]) =>
  writeRows(db, (tx) => insertRows(tx, schema.apps, apps));

describe("the queries give the same as their first form, which asked for each app", () => {
  /** Kept only here, to compare. */
  const oldIsSyncing = (status: "visible" | "hidden") => sql`
    select a.id from apps a where a.visibility = ${status} and exists (
      select 1 from sync_runs r join sync_run_items i on i.run_id = r.id
      where r.status = 'running' and i.app_id = a.id and i.status = 'running')
    order by a.id`;
  const oldOwnersRun = sql`
    select r.id from sync_runs r
    where r.trigger in ('import', 'manual') and r.status in ('queued', 'running') and exists (
      select 1 from sync_run_items i join apps a on a.id = i.app_id and a.visibility = 'visible'
      where i.run_id = r.id and i.status in ('waiting', 'deferred', 'running'))
    order by r.trigger, r.scope, r.started_at limit 1`;
  const idsOf = async (query: SQL) =>
    (await db.execute<{ id: string }>(query)).rows.map(({ id }) => id);

  /** The same numbers in every run of the test. */
  function createPick(seed: number) {
    let state = seed;
    const next = (below: number) => {
      state = (state * 48_271) % 2_147_483_647;
      return state % below;
    };
    return { next, from: <T>(values: readonly T[]) => values[next(values.length)] as T };
  }

  const compare = async () => {
    const syncing = { new: new Set<string>(), old: new Set<string>() };
    for (const visibility of ["visible", "hidden"] as const) {
      const { apps } = await readOverview(db, visibility);
      apps.filter((app) => app.isSyncing).forEach(({ id }) => syncing.new.add(id));
      (await idsOf(oldIsSyncing(visibility))).forEach((id) => syncing.old.add(id));
    }
    const run = (await runStore.findOwnersRun(db))?.id;
    const [oldRun] = await idsOf(oldOwnersRun);
    expect([...syncing.new].toSorted()).toEqual([...syncing.old].toSorted());
    expect(run).toBe(oldRun);
    return { syncing: syncing.new.size, hasRun: run !== undefined };
  };

  test("without any run", async () => {
    await storeApps([make.app(), make.app({ visibility: "hidden" })]);

    expect(await compare()).toEqual({ syncing: 0, hasRun: false });
  });

  test("with 40 mixtures of runs of every status and trigger, some without items", async () => {
    const apps = Array.from({ length: 8 }, (_, i) =>
      make.app({ visibility: i % 3 === 0 ? "hidden" : "visible" }),
    );
    await storeApps(apps);
    const seen: Awaited<ReturnType<typeof compare>>[] = [];
    const combinations = new Set<string>();

    for (let round = 0; round < 40; round++) {
      const pick = createPick(round + 1);
      const runs = Array.from({ length: pick.next(9) }, (_, i) =>
        make.syncRun({
          trigger: pick.from(TRIGGERS),
          scope: pick.from(["all", "app"] as const),
          status: pick.from(RUN_STATUSES),
          total: 8,
          // No two alike, so that one order is right.
          startedAt: new Date(NOW.getTime() - (i + 1) * MINUTE),
        }),
      );
      const items = runs.flatMap((run) =>
        apps
          .filter(() => pick.next(5) === 0)
          .map((app) => make.syncRunItem(run, app, { status: pick.from(ITEM_STATUSES) })),
      );
      runs.forEach(({ trigger, status }) => combinations.add(`${trigger} ${status}`));
      await writeRows(db, async (tx) => {
        await tx.delete(schema.syncRuns);
        await insertRows(tx, schema.syncRuns, runs);
        await insertRows(tx, schema.syncRunItems, items);
      });
      seen.push(await compare());
    }

    // The comparison says something only if both answers come up.
    expect(combinations.size).toBe(RUN_STATUSES.length * TRIGGERS.length);
    expect(new Set(seen.map(({ hasRun }) => hasRun)).size).toBe(2);
    expect(seen.some(({ syncing }) => syncing > 1)).toBe(true);
    expect(seen.some(({ syncing }) => syncing === 0)).toBe(true);
  });
});

interface Plan {
  readonly "Relation Name"?: string;
  readonly "Actual Rows": number;
  readonly "Actual Loops": number;
  readonly "Rows Removed by Filter"?: number;
  readonly "Rows Removed by Join Filter"?: number;
  readonly "Rows Removed by Index Recheck"?: number;
  readonly Plans?: readonly Plan[];
}
const HISTORY = ["sync_runs", "sync_run_items"];

/** The rows of runs and items that a plan has read, those included that it threw away. */
function rowsRead(plan: Plan): number {
  const own = HISTORY.includes(plan["Relation Name"] ?? "")
    ? (plan["Actual Rows"] +
        (plan["Rows Removed by Filter"] ?? 0) +
        (plan["Rows Removed by Index Recheck"] ?? 0)) *
      plan["Actual Loops"]
    : 0;
  return own + (plan.Plans ?? []).reduce((sum, part) => sum + rowsRead(part), 0);
}

describe("the rows that are read do not grow with the history", () => {
  const APPS = 40;
  const OLD_RUNS_EACH = 250;
  /** Each app has one item in the active run, and a query may read that a few times. */
  const MOST_ROWS = 10 * APPS;

  beforeEach(async () => {
    const apps = Array.from({ length: APPS }, () => make.app());
    await storeApps(apps);
    await writeRows(db, async (tx) => {
      await tx.execute(sql`
        with old as materialized (
          select gen_random_uuid() as id, a.id as app_id, now() - n * interval '15 minutes' as at_time
          from apps a, generate_series(1, ${OLD_RUNS_EACH}::int) n),
        runs as (
          insert into sync_runs (id, trigger, scope, status, total, succeeded, started_at, finished_at)
          select id, 'scheduled', 'app', 'completed', 1, 1, at_time, at_time from old)
        insert into sync_run_items (run_id, app_id, status) select id, app_id, 'succeeded' from old`);
      const run = make.syncRun({ trigger: "manual", status: "running", total: APPS, succeeded: 0 });
      await insertRows(tx, schema.syncRuns, [run]);
      await insertRows(
        tx,
        schema.syncRunItems,
        apps.map((app, i) => make.syncRunItem(run, app, { status: i < 5 ? "running" : "waiting" })),
      );
    });
  });

  /** Runs the statements of `read` again, each with its plan. */
  async function historyRead(read: () => Promise<unknown>): Promise<number> {
    const query = vi.spyOn(Client.prototype, "query");
    await read();
    const calls = query.mock.calls.map(
      ([statement, values]) =>
        [statement as unknown as { text: string }, values as unknown as unknown[]] as const,
    );
    query.mockRestore();
    expect(calls.length).toBeGreaterThan(0);
    let rows = 0;
    for (const [{ text }, values] of calls) {
      const filled = text.replaceAll(
        /\$(\d+)/g,
        (_, n: string) => `'${String(values[Number(n) - 1])}'`,
      );
      const { rows: plans } = await db.execute<{ "QUERY PLAN": [{ Plan: Plan }] }>(
        sql.raw(`explain (analyze, format json) ${filled}`),
      );
      for (const { "QUERY PLAN": plan } of plans) rows += rowsRead(plan[0].Plan);
    }
    return rows;
  }

  const QUERIES: [string, () => Promise<unknown>][] = [
    ["the overview", () => readOverview(db, "visible")],
    ["the run of the owner", () => runStore.findOwnersRun(db)],
    ["the sync status", () => readSyncStatus(db, { limit: 200 }, () => Promise.resolve(null))],
  ];

  // Right after an import the database has no statistics yet, and a good plan must not be luck.
  test.each(QUERIES)("%s, without statistics", async (_name, read) => {
    expect(await historyRead(read)).toBeLessThan(MOST_ROWS);
  });

  test.each(QUERIES)("%s, with fresh statistics", async (_name, read) => {
    await owner.execute(sql`analyze`);

    expect(await historyRead(read)).toBeLessThan(MOST_ROWS);
  });
});
