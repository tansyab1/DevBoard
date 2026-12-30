import { lt, sql } from "drizzle-orm";
import type { LockedTransaction } from "@/platform/db/instance-lock";
import { syncPauses, workerState } from "@/platform/db/schema";

/** One heartbeat interval (ADR-0004). A takeover waits longer, so each one is recorded. */
const WORKER_STOP_THRESHOLD_SECONDS = 10;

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

/**
 * Takes the last heartbeat from its row, because a `Date` has no microseconds and would make a gap of
 * exactly 10 seconds longer. Without a row there is no stop.
 */
export const recordWorkerStop: RecordWorkerStop = async (transaction) => {
  const threshold = sql`make_interval(secs => ${WORKER_STOP_THRESHOLD_SECONDS})`;
  await transaction.insert(syncPauses).select(
    transaction
      .select({
        id: sql`gen_random_uuid()`.as("id"),
        kind: sql`'worker_stop'`.as("kind"),
        startedAt: workerState.seenAt,
        endedAt: sql`now()`.as("ended_at"),
      })
      .from(workerState)
      .where(lt(workerState.seenAt, sql`now() - ${threshold}`)),
  );
};
