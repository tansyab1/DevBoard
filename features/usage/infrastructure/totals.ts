import "server-only";
import { and, gte, lt, not, sql, type SQL } from "drizzle-orm";
import type { Database } from "@/platform/db";
import type { LockedTransaction } from "@/platform/db/instance-lock";
import { apps, usageDailyStats, usageEvents } from "@/platform/db/schema";
import { daysBefore, usageLimit, type DayTotals, type TotalsStore } from "../application/totals";

/** ADR-0007: a deletion of all data waits for a batch at most. */
export const BATCH_ROWS = 5_000;
/** See `hasRecentRecord()`. As long as raw events stay. */
const RECENT_DAYS = 14;

const utcDay = (time: Date): string => time.toISOString().slice(0, 10);
const startOf = (day: string): Date => new Date(`${day}T00:00:00.000Z`);
const endOf = (day: string): Date => daysBefore(startOf(day), -1);
/** Not a cast of the time itself, which would use the time zone of the connection. */
const eventDay = sql`(${usageEvents.occurredAt} at time zone 'UTC')::date`;

/** Architecture §6. A sync without a trigger counts as one, so it needs totals before it is deleted. */
const isHighVolume = sql`(${usageEvents.event} = 'rate_limit_sampled' or (
  ${usageEvents.event} in ('sync_completed', 'sync_failed')
  and ${usageEvents.fields}->>'trigger' is distinct from 'manual'))`;
const isOfDay = (day: string) =>
  and(gte(usageEvents.occurredAt, startOf(day)), lt(usageEvents.occurredAt, endOf(day)));

/**
 * Whether anything was recorded on one of the 14 days before today. If not, the instance was off for long,
 * or its clock is wrong, and nothing stored tells the two apart.
 *
 * This protects against a clock that jumps by more than 14 days, and for one night only. What is recorded
 * after the jump has the wrong time too, so if the clock is still far ahead on the second night, that night
 * deletes everything that is too old by the wrong clock. A clock that is up to 14 days ahead is not noticed.
 *
 * After 14 days without a record, for example with the worker switched off, old data stays until something is
 * recorded again. The totals of each night count as records, so a worker that runs goes on cleaning up.
 */
export async function hasRecentRecord(db: Pick<Database, "select">, now: Date): Promise<boolean> {
  const today = startOf(utcDay(now));
  const first = daysBefore(today, RECENT_DAYS);
  const events = await db
    .select({ day: eventDay })
    .from(usageEvents)
    .where(and(gte(usageEvents.occurredAt, first), lt(usageEvents.occurredAt, today)))
    .limit(1);
  if (events.length > 0) return true;
  const totals = await db
    .select({ day: usageDailyStats.day })
    .from(usageDailyStats)
    .where(and(gte(usageDailyStats.day, utcDay(first)), lt(usageDailyStats.day, utcDay(today))))
    .limit(1);
  return totals.length > 0;
}

/**
 * Deletes one batch of `table`, found by the place of its rows, because `usage_events` has no key. `lock`
 * skips rows that another transaction holds, so that a batch never waits in the middle of its rows.
 */
export async function deleteBatch(
  transaction: LockedTransaction,
  table: SQL,
  isOld: SQL | undefined,
  lock: SQL = sql`for update skip locked`,
): Promise<number> {
  const { rowCount } = await transaction.execute(deletionOf(table, isOld, lock));
  return Number(rowCount);
}

const deletionOf = (table: SQL, isOld: SQL | undefined, lock: SQL) => sql`
  delete from ${table} where ctid = any(array(
    select ctid from ${table} where ${isOld} limit ${BATCH_ROWS} ${lock}))`;

/**
 * For a batch of rows that refer to apps. A purge locks its app and then changes or deletes these rows, so
 * the batch takes the apps first too, in the order of their ID (plan.md §4.2). Syncs go on meanwhile.
 */
export async function lockApps(transaction: LockedTransaction): Promise<void> {
  await transaction.select({ id: apps.id }).from(apps).orderBy(apps.id).for("key share");
}

/** Nobody but a purge changes an event, and the runtime role has no right to lock one. */
async function deleteEvents(transaction: LockedTransaction, isOld: SQL | undefined) {
  await lockApps(transaction);
  return deleteBatch(transaction, sql`${usageEvents}`, isOld, sql``);
}

/** A trigger that nobody knows gives a metric that the database refuses, so its day gets no totals. */
function metricsOf(day: string): SQL {
  const { event, fields } = usageEvents;
  return sql`
    select ${event} || '_' || coalesce(${fields}->>'trigger', 'unknown') as metric,
      count(*)::double precision as value
    from ${usageEvents}
    where ${event} in ('sync_completed', 'sync_failed') and ${isOfDay(day)}
    group by 1
    union all
    select 'budget_share_peak',
      greatest(0, max(
        ((${fields}->>'limit')::double precision - (${fields}->>'remaining')::double precision)
        / nullif((${fields}->>'limit')::double precision, 0)))
    from ${usageEvents}
    where ${event} = 'rate_limit_sampled' and ${isOfDay(day)}`;
}

type MetricRow = { metric: string; value: number };
const byMetric = (rows: readonly MetricRow[]): DayTotals =>
  Object.fromEntries(rows.map(({ metric, value }) => [metric, value]));

export const totalsStore = (db: Database): TotalsStore => ({
  async daysWithoutTotals(now) {
    const today = utcDay(now);
    // Totals from before this day would be deleted at once. Only days with raw events need them.
    const first = utcDay(usageLimit(now));
    const { rows } = await db.execute<{ day: string }>(sql`
      with known as (
        select greatest(${first}::date, least(
          (select (min(${usageEvents.occurredAt}) at time zone 'UTC')::date from ${usageEvents}),
          (select min(${usageDailyStats.day}) from ${usageDailyStats}))) as first
      ), days as (
        select first + generate_series(0, ${today}::date - 1 - first) as day from known
        union
        select ${eventDay} from ${usageEvents}
        where ${isHighVolume} and ${usageEvents.occurredAt} < ${startOf(first)}
      )
      select day::text as day from days
      where not exists (select 1 from ${usageDailyStats}
        where ${usageDailyStats.day} = days.day and ${usageDailyStats.metric} = 'totals_done')
      order by day`);
    return rows.map(({ day }) => day);
  },

  async daysToClear(limit) {
    const { rows } = await db.execute<{ day: string }>(sql`
      select distinct ${usageDailyStats.day}::text as day from ${usageEvents}
      join ${usageDailyStats} on ${usageDailyStats.day} = ${eventDay}
        and ${usageDailyStats.metric} = 'totals_done'
      where ${isHighVolume} and ${usageEvents.occurredAt} < ${limit}
      order by day`);
    return rows.map(({ day }) => day);
  },

  async addUp(transaction, day) {
    const { rows } = await transaction.execute<MetricRow>(metricsOf(day));
    return byMetric(rows);
  },

  async storeTotals(transaction, day, totals) {
    const rows = Object.entries(totals).map(([metric, value]) => ({
      day,
      metric: metric as keyof DayTotals,
      value,
    }));
    await transaction
      .insert(usageDailyStats)
      .values(rows)
      .onConflictDoUpdate({
        target: [usageDailyStats.day, usageDailyStats.metric],
        // Some raw events may be gone already: deleted in batches, or before a rollback of the migration.
        set: { value: sql`greatest(${usageDailyStats.value}, excluded.value)` },
      });
  },

  /** One statement sees one state of the table, so no event is deleted that the totals do not hold. */
  async deleteRawEvents(transaction, day, limit) {
    await lockApps(transaction);
    const isOld = and(isHighVolume, isOfDay(day), lt(usageEvents.occurredAt, limit));
    const { rows } = await transaction.execute<MetricRow>(sql`
      with deleted as (${deletionOf(sql`${usageEvents}`, isOld, sql``)} returning 1)
      ${metricsOf(day)}
      union all select 'deleted', count(*) from deleted`);
    const isCount = ({ metric }: MetricRow) => metric === "deleted";
    return {
      totals: byMetric(rows.filter((row) => !isCount(row))),
      deleted: Number(rows.find(isCount)?.value),
    };
  },

  deleteLowVolumeEvents: (transaction, limit) =>
    deleteEvents(transaction, and(not(isHighVolume), lt(usageEvents.occurredAt, limit))),

  deleteTotals: (transaction, limit) =>
    deleteBatch(transaction, sql`${usageDailyStats}`, lt(usageDailyStats.day, utcDay(limit))),
});
