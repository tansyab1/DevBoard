import { and, eq, inArray, lt, lte, ne, notExists, or, sql, type SQL } from "drizzle-orm";
import { alias, type PgTable } from "drizzle-orm/pg-core";
import { IDLE_LIMIT_HOURS } from "@/features/auth/domain/session";
import {
  addUpFinishedDays,
  daysBefore,
  deleteOldUsage,
  usageLimit,
  type Steps,
} from "@/features/usage/application/totals";
import {
  BATCH_ROWS,
  deleteBatch,
  hasRecentRecord,
  lockApps,
  totalsStore,
} from "@/features/usage/infrastructure/totals";
import type { Database } from "@/platform/db";
import { readInstanceState } from "@/platform/db/instance-lock";
import {
  activityItems,
  sessions,
  syncPauses,
  syncRunItems,
  syncRuns,
  webhookDeliveries,
} from "@/platform/db/schema";
import { JobFailure, JOBS, type JobContext } from "@/platform/jobs";
import type { Logger } from "@/platform/logging";
import type { MakeHandler } from "./make-handler";

const HOURS_PER_DAY = 24;
/** Architecture §6 (A-AR7). The periods of the usage data are in `features/usage`. */
const CLOSED_ITEM_DAYS = 100;
const SYNC_RUN_DAYS = 14;
const DELIVERY_DAYS = 30;
/** The Community tab lists as many issues and as many pull requests, open or closed (A-SP7). */
const LISTED_ITEMS = 10;

export interface MaintenanceRun extends Pick<JobContext, "signal" | "write"> {
  readonly database: Database;
  readonly log: Logger;
  /** Every limit counts from here. One time for the whole run, by the clock of the database. */
  readonly now: Date;
}

/** Totals of finished days, then the retention clean-up (ADR-0004). */
export const maintenance: MakeHandler = ({ database, log }) =>
  JOBS.maintenance.handledBy(async (_payload, { signal, write }) => {
    const now = await databaseTime(database);
    await runMaintenance({ database, log, signal, write, now });
  });

async function databaseTime(database: Database): Promise<Date> {
  const { rows } = await database.execute<{ ms: number }>(
    sql`select floor(extract(epoch from now()) * 1000)::double precision as ms`,
  );
  return new Date(Number(rows[0]?.ms));
}

/**
 * Whether the last run that did all its work started more than 24 hours ago (ADR-0004). pg-boss keeps a job
 * for 24 hours after its end, so a run without a row is older than that, or there was none.
 */
export async function isMaintenanceDue(database: Pick<Database, "execute">): Promise<boolean> {
  const { rows } = await database.execute(sql`
    select 1 from pgboss.job
    where name = ${JOBS.maintenance.queue} and state = 'completed'
      and started_on >= now() - interval '24 hours'
    limit 1`);
  return rows.length === 0;
}

/** All data was deleted since the run started. What is there now belongs to a new start. */
class DataDeletedError extends Error {}

/**
 * Safe to repeat and to end at any point: each day and each batch is a transaction of its own, and the next
 * run finds what is left. A step that fails does not stop the others, but it fails the job at the end.
 */
export async function runMaintenance(run: MaintenanceRun): Promise<void> {
  const { database, log, now } = run;
  const { status, dataGeneration } = await readInstanceState(database);
  if (status === "unconfigured") return;
  if (!(await hasRecentRecord(database, now))) {
    log.warn("maintenance does nothing without a record of the last 14 days");
    return;
  }
  const failed: string[] = [];
  const steps = createSteps(run, dataGeneration, failed);
  const store = totalsStore(database);
  try {
    await addUpFinishedDays(store, steps, now);
    await deleteOldUsage(store, steps, now);
    for (const { table, isOld, hasApp } of oldRows(database, now)) {
      await steps.attempt("retention", () =>
        steps.inBatches(async (transaction) => {
          if (hasApp) await lockApps(transaction);
          return deleteBatch(transaction, sql`${table}`, isOld);
        }),
      );
    }
  } catch (error) {
    if (error instanceof DataDeletedError) return;
    throw error;
  }
  if (failed.length > 0) throw new JobFailure("internal_error");
}

function createSteps(
  { database, log, signal, write }: MaintenanceRun,
  generation: number,
  failed: string[],
): Steps {
  const inLock: <T>(work: Parameters<typeof write<T, "key share">>[2]) => Promise<T> = async (
    work,
  ) => {
    const result = await write(database, { lock: "key share", generation }, work);
    if (result.outcome === "refused") throw new DataDeletedError();
    return result.value;
  };
  return {
    write: inLock,
    async inBatches(deleteOne) {
      while ((await inLock(deleteOne)) === BATCH_ROWS);
    },
    async attempt(step, work) {
      try {
        await work();
      } catch (error) {
        signal.throwIfAborted();
        if (error instanceof DataDeletedError) throw error;
        failed.push(step);
        log.error("a step of maintenance failed", { step }, error);
      }
    },
    onUncovered: (day) => log.warn("raw events stay, because their totals miss some", { day }),
  };
}

interface OldRows {
  readonly table: PgTable;
  readonly isOld: SQL | undefined;
  /** The rows refer to an app. */
  readonly hasApp?: true;
}

/** The periods of architecture §6 for all but usage data. "Older than" leaves a row at the limit itself. */
function oldRows(database: Database, now: Date): readonly OldRows[] {
  const newer = alias(activityItems, "newer");
  const tenthNewer = database
    .select({ one: sql`1` })
    .from(newer)
    .where(
      and(
        eq(newer.appId, activityItems.appId),
        eq(newer.kind, activityItems.kind),
        sql`${newer.lastActivityAt} > ${activityItems.lastActivityAt}`,
      ),
    )
    .offset(LISTED_ITEMS - 1)
    .limit(1);
  // One that still waits or runs has no end to count from. If its end is missing, its start counts.
  const isOldRun = and(
    inArray(syncRuns.status, ["completed", "stopped"]),
    lt(
      sql`coalesce(${syncRuns.finishedAt}, ${syncRuns.startedAt})`,
      daysBefore(now, SYNC_RUN_DAYS),
    ),
  );
  const oldRunIds = database.select({ id: syncRuns.id }).from(syncRuns).where(isOldRun);
  const itemsLeft = database
    .select({ one: sql`1` })
    .from(syncRunItems)
    .where(eq(syncRunItems.runId, syncRuns.id));

  return [
    // The opposite of `isSessionActive()`: these sessions are refused already.
    {
      table: sessions,
      isOld: or(
        lte(sessions.lastSeenAt, daysBefore(now, IDLE_LIMIT_HOURS / HOURS_PER_DAY)),
        lte(sessions.absoluteExpiresAt, now),
      ),
    },
    {
      table: activityItems,
      isOld: and(
        ne(activityItems.state, "open"),
        lt(activityItems.lastActivityAt, daysBefore(now, CLOSED_ITEM_DAYS)),
        sql`exists (${tenthNewer})`,
      ),
      hasApp: true,
    },
    // Items first, because a run would take all of its items into its batch.
    { table: syncRunItems, isOld: inArray(syncRunItems.runId, oldRunIds), hasApp: true },
    { table: syncRuns, isOld: and(isOldRun, notExists(itemsLeft)) },
    {
      table: webhookDeliveries,
      isOld: lt(webhookDeliveries.receivedAt, daysBefore(now, DELIVERY_DAYS)),
    },
    { table: syncPauses, isOld: lt(syncPauses.endedAt, usageLimit(now)) },
  ];
}
