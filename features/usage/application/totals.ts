import type { LockedTransaction } from "@/platform/db/instance-lock";
import type { usageDailyStats } from "@/platform/db/schema";

/*
 * Daily totals and the clean-up of usage data (R-042, RF-2, architecture §6). A day is finished when its row
 * `totals_done` exists, and its raw events are deleted only then. Every day is one of UTC.
 */

type Metric = (typeof usageDailyStats.$inferSelect)["metric"];
/** The numbers of one day by metric. */
export type DayTotals = Partial<Readonly<Record<Metric, number>>>;

/** What this file needs of the database. */
export interface TotalsStore {
  /** Finished days without `totals_done`, oldest first. */
  daysWithoutTotals(now: Date): Promise<readonly string[]>;
  /** Days with `totals_done` that still have raw high-volume events from before this time. */
  daysToClear(limit: Date): Promise<readonly string[]>;
  /** Adds up the raw events of a day that are there now. */
  addUp(transaction: LockedTransaction, day: string): Promise<DayTotals>;
  /** Stores them and never lowers a number that is already there. */
  storeTotals(transaction: LockedTransaction, day: string, totals: DayTotals): Promise<void>;
  /** Deletes one batch and adds up the day as it was before, in one statement. */
  deleteRawEvents(
    transaction: LockedTransaction,
    day: string,
    limit: Date,
  ): Promise<{ readonly totals: DayTotals; readonly deleted: number }>;
  /** Each of these deletes one batch and says how many rows are gone. */
  deleteLowVolumeEvents(transaction: LockedTransaction, limit: Date): Promise<number>;
  deleteTotals(transaction: LockedTransaction, limit: Date): Promise<number>;
}

/** How the job runs its steps. Both functions end the job if all data was deleted meanwhile. */
export interface Steps {
  /** One transaction with the lock. */
  write(work: (transaction: LockedTransaction) => Promise<void>): Promise<void>;
  /** One transaction with the lock for each batch, until one is not full. */
  inBatches(deleteBatch: (transaction: LockedTransaction) => Promise<number>): Promise<void>;
  /** Goes on after a failure, which the job reports at its end. */
  attempt(step: string, work: () => Promise<void>): Promise<void>;
}

const DAY_MS = 86_400_000;
/** A-AR7. The clean-up of the usage data, and of the sync pauses that its metrics leave out. */
const RAW_EVENT_DAYS = 14;
const USAGE_MONTHS = 13;

export const daysBefore = (now: Date, days: number): Date =>
  new Date(now.getTime() - days * DAY_MS);

/** The same day and time 13 calendar months earlier, or the last day of a month that is too short. */
export function usageLimit(now: Date): Date {
  const [year, month] = [now.getUTCFullYear(), now.getUTCMonth() - USAGE_MONTHS];
  const lastDay = new Date(Date.UTC(year, month + 1, 0)).getUTCDate();
  const limit = new Date(now);
  limit.setUTCFullYear(year, month, Math.min(now.getUTCDate(), lastDay));
  return limit;
}

const NO_EVENTS: DayTotals = {
  sync_completed_scheduled: 0,
  sync_completed_manual: 0,
  sync_completed_webhook: 0,
  sync_completed_import: 0,
  sync_failed_scheduled: 0,
  sync_failed_manual: 0,
  sync_failed_webhook: 0,
  sync_failed_import: 0,
  budget_share_peak: 0,
};

const finished = (totals: DayTotals): DayTotals => ({ ...NO_EVENTS, ...totals, totals_done: 1 });

/** A day whose totals fail stays without `totals_done`, and the other days get theirs. */
export async function addUpFinishedDays(store: TotalsStore, steps: Steps, now: Date) {
  for (const day of await store.daysWithoutTotals(now)) {
    await steps.attempt(`totals of ${day}`, () =>
      steps.write(async (transaction) =>
        store.storeTotals(transaction, day, finished(await store.addUp(transaction, day))),
      ),
    );
  }
}

/**
 * Raw high-volume events after 14 days and with their totals, the rest and the totals after 13 months.
 *
 * If the clock was ahead for a while, a day was added up too early and went on afterwards. So each batch
 * stores the totals of its day again, in its own transaction. The higher number stays, so no total falls and
 * no event counts twice. One case stays too low: if some events of a day were deleted already and others came
 * after that, nothing says how many there were in all.
 */
export async function deleteOldUsage(store: TotalsStore, steps: Steps, now: Date) {
  const rawLimit = daysBefore(now, RAW_EVENT_DAYS);
  const limit = usageLimit(now);
  for (const day of await store.daysToClear(rawLimit)) {
    await steps.attempt(`raw events of ${day}`, () =>
      steps.inBatches(async (transaction) => {
        const { totals, deleted } = await store.deleteRawEvents(transaction, day, rawLimit);
        await store.storeTotals(transaction, day, finished(totals));
        return deleted;
      }),
    );
  }
  await steps.attempt("low-volume events", () =>
    steps.inBatches((transaction) => store.deleteLowVolumeEvents(transaction, limit)),
  );
  await steps.attempt("daily totals", () =>
    steps.inBatches((transaction) => store.deleteTotals(transaction, limit)),
  );
}
