import "server-only";
import { and, asc, eq, inArray, not, sql, type SQL } from "drizzle-orm";
import type { PgColumn } from "drizzle-orm/pg-core";
import type { LockedTransaction } from "@/platform/db/instance-lock";
import { apps, syncRunItems, syncRuns } from "@/platform/db/schema";

/** A run in one of these states has not ended. */
export const ACTIVE = [
  "queued",
  "running",
] as const satisfies readonly (typeof syncRuns.$inferSelect)["status"][];
/** An item in one of these states has no result. */
export const UNFINISHED = [
  "waiting",
  "deferred",
  "running",
] as const satisfies readonly (typeof syncRunItems.$inferSelect)["status"][];

/** Whether `app-sync` has a job for the app that waits or runs. */
export const hasSharedJob = (appId: PgColumn): SQL<boolean> => sql<boolean>`exists (
  select 1 from pgboss.job
  where name = 'app-sync' and state < 'completed' and singleton_key = ${appId}::text)`;

/** The app of a run item that waits for room in the shared budget. */
export interface WaitingItem {
  readonly appId: string;
  /** The kind of its run, or `manual` if it is in several. It also says which share of the budget pays. */
  readonly priority: "manual" | "import";
}

/**
 * The items that the tick may start, those first that wait longest. The tick asks the budget and queues
 * them itself, together with its other jobs for `app-sync`: all of them must be sent in one order, or the
 * tick can deadlock with "Refresh all" (plan.md §4.2). An item without room goes on waiting.
 */
type ReadWaitingItems = (tx: LockedTransaction) => Promise<readonly WaitingItem[]>;

/**
 * The apps of the owner's runs that nobody is about to sync. An item without a job found no room, or its
 * worker stopped in the middle.
 */
export const readWaitingItems: ReadWaitingItems = async (tx) => {
  const rows = await tx
    .select({
      appId: syncRunItems.appId,
      isManual: sql<boolean>`bool_or(${syncRuns.trigger} = 'manual')`,
    })
    .from(syncRunItems)
    .innerJoin(syncRuns, eq(syncRuns.id, syncRunItems.runId))
    .innerJoin(apps, and(eq(apps.id, syncRunItems.appId), eq(apps.visibility, "visible")))
    .where(
      and(
        inArray(syncRuns.status, ACTIVE),
        inArray(syncRuns.trigger, ["manual", "import"]),
        inArray(syncRunItems.status, UNFINISHED),
        not(hasSharedJob(syncRunItems.appId)),
      ),
    )
    .groupBy(syncRunItems.appId)
    .orderBy(sql`min(${syncRuns.startedAt})`, asc(syncRunItems.appId));
  return rows.map(({ appId, isManual }) => ({ appId, priority: isManual ? "manual" : "import" }));
};
