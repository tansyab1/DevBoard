import type { LockedTransaction } from "@/platform/db/instance-lock";

/**
 * Called once per start, before the first new heartbeat and in the same transaction. In it, `now()` of
 * PostgreSQL is the time of that heartbeat. If this fails, the worker does not start.
 *
 * `lastSeenAt` is the last heartbeat of the worker before this one. `undefined`: there was none, for
 * example because everything was deleted since.
 */
type RecordWorkerStop = (
  transaction: LockedTransaction,
  lastSeenAt: Date | undefined,
) => Promise<void>;

/** @stub T-039 */
export const recordWorkerStop: RecordWorkerStop = () => Promise.resolve();
