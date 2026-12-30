import "server-only";
import type { LockedTransaction } from "@/platform/db/instance-lock";
import { JOBS, type Jobs } from "@/platform/jobs";

/**
 * Queues a sync of an app that became visible again, inside the caller's transaction. `true` only if
 * a job was queued; `false` if one already waits, which then serves this request too.
 *
 * It has the priority of a manual refresh (ADR-0007), and so it also pays like one. To queue it together with
 * the change of the visibility, write that change in `writeWithLock()` and call this with the same
 * transaction, after the change, because job rows are locked last (plan.md §4.2). `send()` uses no connection
 * of its own, so an undone change leaves no job. `jobs` comes from `webJobs()`, which has
 * to be called before the transaction.
 */
type QueueAppSync = (
  tx: LockedTransaction,
  input: { readonly appId: string; readonly jobs: Pick<Jobs, "send"> },
) => Promise<boolean>;

export const queueAppSync: QueueAppSync = async (tx, { appId, jobs }) =>
  (await jobs.send(tx, JOBS.appSync, { appId }, { priority: "manual" })) === "queued";
