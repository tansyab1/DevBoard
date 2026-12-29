import { sql } from "drizzle-orm";
import type { Database } from "@/platform/db";
import { apps, rateLimitState, syncPauses } from "@/platform/db/schema";
import { metrics, QUEUES, type RateLimitResource } from "@/platform/metrics";
import type { StartPart } from "./context";

/*
 * Syncs and requests are counted where they end. The other metrics of architecture §8 are in the database,
 * and are read when Prometheus asks. So they are never older than the answer, and nothing runs in between.
 */

type Readable = Pick<Database, "execute">;

/** An answer to `/metrics`. */
export interface MetricsText {
  readonly contentType: string;
  readonly text: string;
}
/** `undefined`: the database did not answer, so there is no value that is true now. */
type ReadMetrics = () => Promise<MetricsText | undefined>;

let current: ReadMetrics | undefined;

/** What answers `/metrics`. `undefined` in a standby and after the stop: only the worker that works has metrics. */
export const metricsReader = (): ReadMetrics | undefined => current;

/** Called once, after the queues are registered. */
export const startMetrics: StartPart = ({ database, log }) => {
  let running: ReturnType<ReadMetrics> | undefined;

  async function measure(): Promise<MetricsText | undefined> {
    try {
      metrics.setOldestSyncAge(await readOldestSyncAge(database));
      setBudgets(await readBudgets(database));
      const waiting = await readQueues(database);
      for (const queue of QUEUES) metrics.setQueueDepth(queue, waiting.get(queue) ?? 0);
    } catch (error) {
      log.error("the metrics are not measured", {}, error);
      return undefined;
    }
    return { contentType: metrics.registry.contentType, text: await metrics.registry.metrics() };
  }
  /** Questions at the same time share one answer, so they never take more than one connection of the pool. */
  const read: ReadMetrics = () =>
    (running ??= measure().finally(() => {
      running = undefined;
    }));

  current = read;
  return Promise.resolve(() => {
    if (current === read) current = undefined;
  });
};

/**
 * The age in seconds of the visible app whose last sync started first, without the time that pauses cover
 * since then. That is the age of FR-23, as `storeFreshnessCheck()` counts it, and a test compares the two.
 * So a pause that GitHub asks for, an outage and a stop of the worker do not make it older, while a delay by
 * DevBoard's own budget does. `null` if no visible app was ever synced.
 */
export async function readOldestSyncAge(db: Readable, now?: Date): Promise<number | null> {
  const at = sql`coalesce(${now?.toISOString() ?? null}::timestamptz, now())`;
  const { rows } = await db.execute<{ age: number | null }>(sql`
    with synced as (
      select ${apps.lastSyncedAt} as synced_at from ${apps}
      where ${apps.visibility} = 'visible' and ${apps.lastSyncedAt} is not null
    ), paused as materialized (
      select lower(part) as since, upper(part) as until
      from (
        select unnest(range_agg(tstzrange(${syncPauses.startedAt}, least(${syncPauses.endedAt}, ${at})))) as part
        from ${syncPauses}
        where ${syncPauses.startedAt} < ${at} and (${syncPauses.endedAt} is null
          or ${syncPauses.endedAt} > (select min(synced_at) from synced))
      ) as merged
    )
    select greatest(0, extract(epoch from max(${at} - synced_at - (
      select coalesce(sum(until - greatest(since, synced_at)), interval '0') from paused where until > synced_at
    ))))::float8 as age
    from synced having count(*) > 0`);
  return rows[0]?.age ?? null;
}

/** A type, because `execute()` takes no interface. */
type Budget = { readonly resource: RateLimitResource; readonly ratio: number };

/** After the end of GitHub's hour nothing is used, also before the next request. */
async function readBudgets(db: Readable): Promise<readonly Budget[]> {
  const { rows } = await db.execute<Budget>(sql`
    select ${rateLimitState.resource} as resource,
      case when ${rateLimitState.resetAt} > now()
        then ${rateLimitState.used}::float8 / ${rateLimitState.limit} else 0 end as ratio
    from ${rateLimitState} where ${rateLimitState.limit} > 0`);
  return rows;
}

function setBudgets(budgets: readonly Budget[]): void {
  // "Delete all data" removes the rows. Without this, the old share would stay.
  metrics.registry.getSingleMetric("github_budget_used_ratio")?.reset();
  for (const { resource, ratio } of budgets) metrics.setBudgetUsed(resource, ratio);
}

/** The jobs that wait, by queue. pg-boss has queues of its own, which are not in the list of the labels. */
async function readQueues(db: Readable): Promise<ReadonlyMap<string, number>> {
  const { rows } = await db.execute<{ name: string; jobs: number }>(sql`
    select name, count(*)::int as jobs from pgboss.job
    where state in ('created', 'retry') group by name`);
  return new Map(rows.map(({ name, jobs }) => [name, jobs]));
}
