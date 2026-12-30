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

/** Below the 10 seconds that Prometheus waits by default, so that it gets an answer. */
const LIMIT_MS = 9_000;
/** Measurements that do not end keep a connection of the pool until its own limit. The pool has 10. */
const MOST_OPEN = 2;

/** Called once, after the queues are registered. */
export const startMetrics: StartPart = ({ database, clock, log }) => {
  let running: ReturnType<ReadMetrics> | undefined;
  /** Also those that nobody waits for any more. */
  let open = 0;

  async function measure(): Promise<MetricsText | undefined> {
    const done = new AbortController();
    const late = new AbortController();
    try {
      if (open >= MOST_OPEN) throw new Error("Earlier measurements have not ended.");
      open += 1;
      const work = readValues(database, late.signal).finally(() => {
        open -= 1;
      });
      const limit = clock.wait(LIMIT_MS, done.signal).then(() => {
        late.abort();
        throw new Error("The database did not answer in time.");
      });
      setValues(await Promise.race([work, limit]));
    } catch (error) {
      log.error("the metrics are not measured", {}, error);
      return undefined;
    } finally {
      done.abort();
    }
    return { contentType: metrics.registry.contentType, text: await metrics.registry.metrics() };
  }
  /** Questions at the same time share one answer, so they take one connection of the pool. */
  const read: ReadMetrics = () =>
    (running ??= measure().finally(() => {
      running = undefined;
    }));

  current = read;
  return Promise.resolve(() => {
    if (current === read) current = undefined;
  });
};

interface Values {
  readonly age: number | null;
  readonly budgets: readonly Budget[];
  readonly waiting: ReadonlyMap<string, number>;
}

/** One after the other. After the signal it asks nothing more. */
async function readValues(db: Readable, late: AbortSignal): Promise<Values> {
  const age = await readOldestSyncAge(db);
  late.throwIfAborted();
  const budgets = await readBudgets(db);
  late.throwIfAborted();
  return { age, budgets, waiting: await readQueues(db) };
}

function setValues({ age, budgets, waiting }: Values): void {
  metrics.setOldestSyncAge(age);
  // "Delete all data" removes the rows. Without this, the old share would stay.
  metrics.registry.getSingleMetric("github_budget_used_ratio")?.reset();
  for (const { resource, ratio } of budgets) metrics.setBudgetUsed(resource, ratio);
  for (const queue of QUEUES) metrics.setQueueDepth(queue, waiting.get(queue) ?? 0);
}

/**
 * The age in seconds of the visible app whose last sync started first, without the time that pauses cover
 * since then. That is the age of FR-23, as `storeFreshnessCheck()` counts it, and a test compares the two.
 * So a pause that GitHub asks for, an outage and a stop of the worker do not make it older, while a delay by
 * DevBoard's own budget does. `null` if no visible app was ever synced.
 *
 * No app that was synced later can be older without the pauses, because a pause covers no more than the time
 * that passes. So one app is enough, and the cost grows with the pauses only. Overlaps count once.
 */
export async function readOldestSyncAge(db: Readable, now?: Date): Promise<number | null> {
  const at = sql`coalesce(${now?.toISOString() ?? null}::timestamptz, now())`;
  const { rows } = await db.execute<{ age: number }>(sql`
    with oldest as (
      select min(${apps.lastSyncedAt}) as synced_at from ${apps} where ${apps.visibility} = 'visible'
    ), paused as (
      select unnest(range_agg(tstzrange(greatest(${syncPauses.startedAt}, synced_at), least(${syncPauses.endedAt}, ${at})))) as part
      from ${syncPauses}, oldest
      where synced_at < ${at} and ${syncPauses.startedAt} < ${at}
        and (${syncPauses.endedAt} is null or ${syncPauses.endedAt} > synced_at)
    )
    select greatest(0, extract(epoch from ${at} - synced_at - (
      select coalesce(sum(upper(part) - lower(part)), interval '0') from paused
    )))::float8 as age
    from oldest where synced_at is not null`);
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

/** The jobs that wait, by queue. pg-boss has queues of its own, which are not in the list of the labels. */
async function readQueues(db: Readable): Promise<ReadonlyMap<string, number>> {
  const { rows } = await db.execute<{ name: string; jobs: number }>(sql`
    select name, count(*)::int as jobs from pgboss.job
    where state in ('created', 'retry') group by name`);
  return new Map(rows.map(({ name, jobs }) => [name, jobs]));
}
