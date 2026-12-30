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

const isOwners = inArray(syncRuns.trigger, ["manual", "import"]);

/**
 * Tells the owner why these items still wait, and until when (ADR-0005, "No room"). The sync that found no
 * room stored a time too, but later requests of others can move it. An item that somebody else has locked
 * keeps its time until the next tick, so that the tick waits for nobody here.
 *
 * Since the tick read the items, a sync can have started one. It must stay `running`, or the end of that sync
 * would not count it.
 */
export async function deferItems(
  tx: LockedTransaction,
  items: readonly WaitingItem[],
  expectedAt: Date,
): Promise<void> {
  if (items.length === 0) return;
  const appIds = items.map((item) => item.appId);
  const { runId, appId, status } = syncRunItems;
  const free = tx
    .select({ runId, appId })
    .from(syncRunItems)
    .innerJoin(syncRuns, eq(syncRuns.id, runId))
    .where(
      and(
        inArray(syncRuns.status, ACTIVE),
        isOwners,
        inArray(status, UNFINISHED),
        inArray(appId, appIds),
        not(hasSharedJob(appId)),
      ),
    )
    .for("update", { of: syncRunItems, skipLocked: true });
  await tx
    .update(syncRunItems)
    .set({ status: "deferred", deferredReason: "budget", expectedAt })
    .where(sql`(${runId}, ${appId}) in ${free}`);
}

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
        isOwners,
        inArray(syncRunItems.status, UNFINISHED),
        not(hasSharedJob(syncRunItems.appId)),
      ),
    )
    .groupBy(syncRunItems.appId)
    .orderBy(sql`min(${syncRuns.startedAt})`, asc(syncRunItems.appId));
  return rows.map(({ appId, isManual }) => ({ appId, priority: isManual ? "manual" : "import" }));
};
