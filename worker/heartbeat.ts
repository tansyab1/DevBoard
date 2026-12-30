import { and, eq, isNull, lt, lte, ne, sql, type SQL } from "drizzle-orm";
import type { Database } from "@/platform/db";
import {
  readInstanceState,
  writeWithLock,
  type LockedTransaction,
  type WriteResult,
} from "@/platform/db/instance-lock";
import { rateLimitState, syncPauses, workerState } from "@/platform/db/schema";
import type { StartPart } from "./context";
import { recordWorkerStop } from "./worker-stop";

/** ADR-0004. */
const INTERVAL_MS = 10_000;
/** After the 25 seconds of the jobs, and before the process ends itself after 28. */
const STOP_LIMIT_MS = 2_000;

/**
 * Writes the first heartbeat, then one every 10 seconds. It fails if the first one does: the next start
 * must find the pauses of the last worker as they are, and not among those that this one opens.
 */
export const startHeartbeat: StartPart = async ({ database, clock, log }) => {
  await takeOver(database);
  const stopping = new AbortController();

  async function goOn(): Promise<void> {
    for (;;) {
      try {
        await clock.wait(INTERVAL_MS, stopping.signal);
      } catch {
        return;
      }
      try {
        await beat(database);
      } catch (error) {
        log.error("the heartbeat was not written", {}, error);
      }
    }
  }
  const ended = goOn();

  return async () => {
    stopping.abort();
    const done = new AbortController();
    const limit = clock.wait(STOP_LIMIT_MS, done.signal).catch(() => {});
    await Promise.race([ended, limit]);
    done.abort();
  };
};

/** The first heartbeat of this worker. In one transaction, it ends what the last worker left open. */
export const takeOver = (database: Database): Promise<WriteResult<void>> =>
  writeNow(database, async (transaction) => {
    const [last] = await transaction.select({ seenAt: workerState.seenAt }).from(workerState);
    await recordWorkerStop(transaction, last?.seenAt);

    const lastSeen = sql`(select ${workerState.seenAt} from ${workerState})`;
    await transaction
      .update(syncPauses)
      .set({ endedAt: notBeforeStart(lastSeen) })
      .where(and(isNull(syncPauses.endedAt), ne(syncPauses.kind, "rate_limit")));
    await endRateLimits(transaction, lastSeen);

    const now = { startedAt: sql`now()`, seenAt: sql`now()` };
    await transaction
      .insert(workerState)
      .values(now)
      .onConflictDoUpdate({ target: workerState.onlyRow, set: now });
  });

/** Each later heartbeat. A deletion of all data removes the row, so it may have to be made again. */
export const beat = (database: Database): Promise<WriteResult<void>> =>
  writeNow(database, async (transaction) => {
    const started = sql`(select ${workerState.startedAt} from ${workerState})`;
    // Only those of the last worker. The gateway ends the pauses that it opens itself.
    await endRateLimits(transaction, sql`now()`, lt(syncPauses.startedAt, started));
    await transaction
      .insert(workerState)
      .values({ startedAt: sql`now()`, seenAt: sql`now()` })
      .onConflictDoUpdate({ target: workerState.onlyRow, set: { seenAt: sql`now()` } });
  });

async function writeNow(
  database: Database,
  write: (transaction: LockedTransaction) => Promise<void>,
): Promise<WriteResult<void>> {
  const { dataGeneration } = await readInstanceState(database);
  return writeWithLock(database, { lock: "key share", generation: dataGeneration }, write);
}

/** Ends the open ones once GitHub allows the next request. `unknown` counts if no time is stored. */
async function endRateLimits(
  transaction: LockedTransaction,
  unknown: SQL,
  which?: SQL,
): Promise<void> {
  // The table does not say which of the two limits it was, so the later one counts.
  const allowed = sql`(select max(${rateLimitState.blockedUntil}) from ${rateLimitState})`;
  const end = sql`coalesce(${allowed}, ${unknown})`;
  await transaction
    .update(syncPauses)
    .set({ endedAt: notBeforeStart(end) })
    .where(
      and(
        isNull(syncPauses.endedAt),
        eq(syncPauses.kind, "rate_limit"),
        lte(end, sql`now()`),
        which,
      ),
    );
}

/** The database refuses a pause that ends before it starts. Without a time, it ends at its start. */
const notBeforeStart = (end: SQL) => sql`greatest(${syncPauses.startedAt}, ${end})`;
