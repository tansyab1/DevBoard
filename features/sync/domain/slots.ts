import { queueFor } from "./retry";

/*
 * When an app is due (ADR-0005). Each app has a fixed place inside the period, so the syncs stay spread,
 * whatever happened before. The periods are counted from 1970, so nothing else has to be stored.
 */

const MINUTE_MS = 60_000;
const DAY_MS = 24 * 60 * MINUTE_MS;
/** The fractions of its multiples fill the range from 0 to 1 evenly, for any number of apps. */
const GOLDEN_RATIO = 0.618034;

interface Slot {
  /** `apps.sync_slot`: from 0 to below 1. */
  readonly syncSlot: number;
  /** `instance_state.sync_interval_minutes`. */
  readonly intervalMinutes: number;
}

/** 80% of the interval. The rest is for the wait for the tick and for a free worker. */
export const syncPeriodMs = (intervalMinutes: number): number =>
  (intervalMinutes * MINUTE_MS * 4) / 5;

/** The slot of the app that gets this number at its import (`instance_state.next_slot_number`). */
export const slotOfApp = (number: number): number => (number * GOLDEN_RATIO) % 1;

function firstSlotAfter({ syncSlot, intervalMinutes }: Slot, time: number): number {
  const period = syncPeriodMs(intervalMinutes);
  const offset = Math.floor(syncSlot * period);
  return (Math.floor((time - offset) / period) + 1) * period + offset;
}

/** The first slot after a sync has ended, but never later than one period after it started. */
export function nextSlot(sync: Slot & { readonly startedAt: Date; readonly endedAt: Date }): Date {
  const latest = sync.startedAt.getTime() + syncPeriodMs(sync.intervalMinutes);
  return new Date(Math.min(firstSlotAfter(sync, sync.endedAt.getTime()), latest));
}

interface DueTime {
  /** `apps.next_sync_at`. */
  readonly nextSyncAt: Date;
  readonly now: Date;
}

/**
 * Whether the app is due. No rule gives a time that is more than one period away, so such a one is from a
 * clock that was set back since. Without this, the app would wait until the clock is there again.
 */
export function isDue({
  nextSyncAt,
  intervalMinutes,
  now,
}: DueTime & Pick<Slot, "intervalMinutes">): boolean {
  const wait = nextSyncAt.getTime() - now.getTime();
  return wait <= 0 || wait > syncPeriodMs(intervalMinutes);
}

/** Whether a scheduled sync has to read everything. A time in the future is from before a clock was set back. */
export function isFullPassDue(lastFullSyncAt: Date | null, now: Date): boolean {
  if (!lastFullSyncAt || lastFullSyncAt > now) return true;
  return now.getTime() - lastFullSyncAt.getTime() >= DAY_MS;
}

/** Whether an app that is due has waited for its slot, and not only for the time after a failure. */
export const isSlotReached = ({ nextSyncAt, now, ...slot }: Slot & DueTime): boolean =>
  firstSlotAfter(slot, nextSyncAt.getTime() - 1) <= now.getTime();

/** What the new due time of an app depends on. */
export interface ScheduledApp extends Pick<Slot, "syncSlot"> {
  readonly nextSyncAt: Date;
  /** Of its last sync, or `null` if there was none. */
  readonly startedAt: Date | null;
  readonly consecutiveFailures: number;
}

/**
 * The due time after a change of the interval, by the rule of `nextSlot()` for a sync that ends now. An app
 * whose last sync is longer ago than the new period would be due at once by that rule, and so would most of
 * the others. These wait for their slot instead, but not longer than they had to before.
 */
export function dueAfterChange(
  { syncSlot, nextSyncAt, startedAt, consecutiveFailures }: ScheduledApp,
  { intervalMinutes, now }: Pick<Slot, "intervalMinutes"> & Pick<DueTime, "now">,
): Date {
  const slot = { syncSlot, intervalMinutes };
  const due = nextSlot({ ...slot, startedAt: startedAt ?? new Date(0), endedAt: now });
  const isOverdue = due <= now;
  const time = isOverdue ? firstSlotAfter(slot, now.getTime()) : due.getTime();
  // The attempts of 1 to 8 minutes after a failure do not depend on the interval, only their limit does.
  const mayKeep = isOverdue || queueFor(consecutiveFailures) === "app-sync";
  return new Date(mayKeep ? Math.min(time, nextSyncAt.getTime()) : time);
}
