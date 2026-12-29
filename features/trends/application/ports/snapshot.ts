import "server-only";
import type { LockedTransaction } from "@/platform/db/instance-lock";
import type { Jobs } from "@/platform/jobs";
import { insertSnapshot, insertStart } from "../snapshots";

export { isContributorCountIncomplete } from "../../domain/contributor-count";

/**
 * Writes the numbers of one app for one UTC day (`YYYY-MM-DD`) inside the caller's transaction.
 * `true` only if a row was written.
 */
type WriteSnapshot = (
  tx: LockedTransaction,
  input: { readonly appId: string; readonly day: string },
) => Promise<boolean>;

export const writeSnapshot: WriteSnapshot = insertSnapshot;

/**
 * Called by every sync that stores its result, inside that transaction, after the app has its star count.
 * Only the first call for an app does something: it writes the first snapshot and the row of the star
 * backfill, and queues the backfill if there are stars. `true` only then.
 */
type StartTrends = (
  tx: LockedTransaction,
  input: { readonly appId: string; readonly jobs: Pick<Jobs, "send"> },
) => Promise<boolean>;

export const startTrends: StartTrends = insertStart;
