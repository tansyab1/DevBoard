import "server-only";
import type { LockedTransaction } from "@/platform/db/instance-lock";

/** The app of a run item that waits for room in the shared budget. */
export interface WaitingItem {
  readonly appId: string;
  /** The kind of its run. It also says which share of the budget pays. */
  readonly priority: "manual" | "import";
}

/**
 * The items that the tick may start, those first that wait longest. The tick asks the budget and queues
 * them itself, together with its other jobs for `app-sync`: all of them must be sent in one order, or the
 * tick can deadlock with "Refresh all" (plan.md §4.2). An item without room goes on waiting.
 */
type ReadWaitingItems = (tx: LockedTransaction) => Promise<readonly WaitingItem[]>;

/** @stub T-054 finds nothing that waits. */
export const readWaitingItems: ReadWaitingItems = () => Promise.resolve([]);
