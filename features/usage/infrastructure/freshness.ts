import "server-only";
import { sql } from "drizzle-orm";
import type { Database } from "@/platform/db";
import { writeWithLock, type LockedTransaction } from "@/platform/db/instance-lock";
import { apps, syncPauses, usageDailyStats } from "@/platform/db/schema";

/** An app passes up to this age (FR-23). */
const FRESH_MINUTES = 15;
/** The G3 value counts a check if at most one app in so many is failing, rounded down, and at least one. */
const APPS_PER_FAILING = 10;

/** What one check found about the visible apps. A type, because `execute()` takes no interface. */
type Found = {
  readonly visible: number;
  readonly failing: number;
  readonly passed: boolean;
  readonly passedRaw: boolean;
  readonly healthyPassed: boolean;
};

/**
 * Checks the age of every visible app at `now` and adds the check to the totals of its day in UTC
 * (R-043, architecture §6). `false` if all data was deleted since the work with this `generation` started:
 * then nothing is stored. Throws if the database fails.
 */
export async function storeFreshnessCheck(
  db: Database,
  { generation, now }: { readonly generation: number; readonly now: Date },
): Promise<boolean> {
  const { outcome } = await writeWithLock(db, { lock: "key share", generation }, async (tx) =>
    addToDay(tx, now, await checkApps(tx, now)),
  );
  return outcome === "written";
}

/**
 * The age of an app is the time since its last sync started. Without the pauses means without the time they
 * cover since then: overlaps count once, and an open one counts until `now`. A delay by DevBoard's own budget
 * makes no pause, so it counts. A sync may have started after `now`, which is the time of the tick.
 *
 * A pause matters only to an app that is late, and only if it ended after the last sync of one. Reading no
 * other keeps the check short with many stored pauses.
 *
 * An app that was never synced has no age: it does not pass, and it is neither healthy nor failing (R-032).
 * If there is no app, no app is late. The answer is always one row.
 *
 * Failing or recovering is `is_failing` (A-SP10). Healthy is every other app that has an age, as in
 * `isHealthy()` of `platform/github/breaker/choice.ts`. A test compares the two.
 */
async function checkApps(tx: LockedTransaction, now: Date): Promise<readonly Found[]> {
  const at = sql`${now.toISOString()}::timestamptz`;
  const limit = sql`make_interval(mins => ${FRESH_MINUTES})`;
  const { rows } = await tx.execute<Found>(sql`
    with checked as (
      select ${at} - ${apps.lastSyncedAt} as age, ${apps.lastSyncedAt} as synced_at,
        ${apps.consecutiveFailures} > 0 and ${apps.lastSyncedAt} is not null as is_failing
      from ${apps} where ${apps.visibility} = 'visible'
    ), paused as materialized (
      select lower(part) as since, upper(part) as until
      from (
        select unnest(range_agg(tstzrange(${syncPauses.startedAt}, least(${syncPauses.endedAt}, ${at})))) as part
        from ${syncPauses}
        where ${syncPauses.startedAt} < ${at} and (${syncPauses.endedAt} is null
          or ${syncPauses.endedAt} > (select min(synced_at) from checked where age > ${limit}))
      ) as merged
    ), reduced as (
      select is_failing, age, case when age > ${limit}
        then age - (select coalesce(sum(until - greatest(since, synced_at)), interval '0')
          from paused where until > synced_at)
        else age end as age_without_pauses
      from checked
    )
    select
      count(*)::int as "visible",
      (count(*) filter (where is_failing))::int as "failing",
      coalesce(bool_and(coalesce(age_without_pauses <= ${limit}, false)), true) as "passed",
      coalesce(bool_and(coalesce(age <= ${limit}, false)), true) as "passedRaw",
      coalesce(bool_and(age_without_pauses <= ${limit}) filter (where not is_failing), true) as "healthyPassed"
    from reduced`);
  return rows;
}

/** All five, also those that this check adds nothing to. */
function totalsOf({ visible, failing, passed, passedRaw, healthyPassed }: Found) {
  const isInLimit = failing <= Math.max(1, Math.floor(visible / APPS_PER_FAILING));
  return [
    { metric: "freshness_checks", value: 1 },
    { metric: "freshness_passed", value: Number(passed) },
    { metric: "freshness_passed_raw", value: Number(passedRaw) },
    { metric: "freshness_checks_in_limit", value: Number(isInLimit) },
    { metric: "freshness_healthy_passed", value: Number(isInLimit && healthyPassed) },
  ] as const;
}

async function addToDay(tx: LockedTransaction, now: Date, found: readonly Found[]): Promise<void> {
  const day = now.toISOString().slice(0, 10);
  await tx
    .insert(usageDailyStats)
    .values(found.flatMap(totalsOf).map((total) => ({ day, ...total })))
    .onConflictDoUpdate({
      target: [usageDailyStats.day, usageDailyStats.metric],
      set: { value: sql`${usageDailyStats.value} + excluded.value` },
    });
}
