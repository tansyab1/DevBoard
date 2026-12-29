import "server-only";
import { and, asc, eq, exists, inArray, lte, or, sql } from "drizzle-orm";
import type { Database } from "@/platform/db";
import type { LockedTransaction } from "@/platform/db/instance-lock";
import { apps, syncRunItems, syncRuns } from "@/platform/db/schema";
import type { ItemResult, RunStore, StoredSync } from "../application/runs";
import { ACTIVE, UNFINISHED } from "../application/waiting-items";

/*
 * The rows of `sync_runs` and `sync_run_items`. Every writer locks the apps first and then the runs, each in
 * the order of their ID, and the items last (plan.md §4.2). So call none of these after `github_users` or
 * after a job was queued.
 */

type RunRow = typeof syncRuns.$inferSelect;
type Reader = Pick<Database, "select">;

/**
 * Whether something of the run is still to do. The items of a deleted app are gone, and a hidden app is not
 * synced, so neither keeps a run open.
 */
const hasWork = (db: Reader, appIds?: readonly string[]) =>
  exists(
    db
      .select({ one: sql`1` })
      .from(syncRunItems)
      .innerJoin(apps, and(eq(apps.id, syncRunItems.appId), eq(apps.visibility, "visible")))
      .where(
        and(
          eq(syncRunItems.runId, syncRuns.id),
          inArray(syncRunItems.status, UNFINISHED),
          appIds && inArray(syncRunItems.appId, [...appIds]),
        ),
      ),
  );
const isActive = (db: Reader, appIds?: readonly string[]) =>
  and(inArray(syncRuns.status, ACTIVE), hasWork(db, appIds));

/** What the owner can start. */
export type StartedBy = Pick<RunRow, "scope"> & { readonly trigger: "manual" | "import" };

/** Two numbers, so that it cannot be the lock of the worker or of the migrations, which have one. */
const START_LOCK = sql`select pg_advisory_xact_lock(1146307183, 1)`;

/**
 * The visible apps of the list, or all of them, by ID. From here on none of them can be deleted, and nobody else starts a
 * run, until the transaction ends. `FOR KEY SHARE` on `instance_state` alone would allow two starts at once.
 */
export async function prepareStart(
  transaction: LockedTransaction,
  appIds: readonly string[] | "visible",
): Promise<string[]> {
  const isListed = appIds === "visible" ? undefined : inArray(apps.id, [...appIds]);
  const found = await transaction
    .select({ id: apps.id })
    .from(apps)
    .where(and(isListed, eq(apps.visibility, "visible")))
    .orderBy(asc(apps.id))
    .for("key share");
  await transaction.execute(START_LOCK);
  return found.map(({ id }) => id);
}

/** The active run of this kind. A refresh of one app matches only a run for this app. */
export async function findActiveRun(
  db: Reader,
  { trigger, scope }: StartedBy,
  appIds: readonly string[],
): Promise<string | undefined> {
  const [run] = await db
    .select({ id: syncRuns.id })
    .from(syncRuns)
    .where(
      and(
        eq(syncRuns.trigger, trigger),
        eq(syncRuns.scope, scope),
        isActive(db, scope === "app" ? appIds : undefined),
      ),
    )
    .limit(1);
  return run?.id;
}

export const insertRun: RunStore["insertRun"] = async (transaction, run, appIds) => {
  const id = crypto.randomUUID();
  await transaction.insert(syncRuns).values({ ...run, id, total: appIds.length });
  const status = run.status === "running" ? "running" : "waiting";
  await transaction
    .insert(syncRunItems)
    .values(appIds.map((appId) => ({ runId: id, appId, status }) as const));
  return id;
};

const holdApp: RunStore["holdApp"] = async (transaction, appId) => {
  const [app] = await transaction
    .select({ visibility: apps.visibility })
    .from(apps)
    .where(eq(apps.id, appId))
    .for("key share");
  return app?.visibility === "visible";
};

/**
 * Marks what is still to do for the app, in the runs with one of these triggers. An item that is already
 * `running` was left behind by a worker that stopped, because an app has one active job in each queue.
 */
const startItems: RunStore["startItems"] = async (transaction, appId, triggers) => {
  const runs = await transaction
    .select({ id: syncRuns.id, trigger: syncRuns.trigger })
    .from(syncRuns)
    .where(and(inArray(syncRuns.trigger, triggers), isActive(transaction, [appId])))
    .orderBy(asc(syncRuns.id))
    .for("no key update");
  const ids = runs.map(({ id }) => id);
  await transaction.update(syncRuns).set({ status: "running" }).where(inArray(syncRuns.id, ids));
  await transaction
    .update(syncRunItems)
    .set({ status: "running", deferredReason: null, expectedAt: null })
    .where(
      and(
        inArray(syncRunItems.runId, ids),
        eq(syncRunItems.appId, appId),
        inArray(syncRunItems.status, UNFINISHED),
      ),
    );
  return runs;
};

/** Of an item that no sync works for. */
const WAITS = ["waiting", "deferred"] as const;

/** The owner's runs that are not younger than this sync, and in which the app waits without a sync. */
const isServedBy = (db: Reader, appId: string, { startedAt }: StoredSync) =>
  and(
    inArray(syncRuns.trigger, ["manual", "import"]),
    lte(syncRuns.startedAt, startedAt),
    exists(
      db
        .select({ one: sql`1` })
        .from(syncRunItems)
        .where(
          and(
            eq(syncRunItems.runId, syncRuns.id),
            eq(syncRunItems.appId, appId),
            inArray(syncRunItems.status, WAITS),
          ),
        ),
    ),
  );

/**
 * Stores the result of one app in the runs, each with its own, and counts it. An item that is not `running`
 * any more is left alone, so nothing is counted twice. If the sync has `stored` the app, the items that wait
 * for it in other runs have succeeded too. All runs are locked at once and in one order.
 */
const storeResults: RunStore["storeResults"] = async (transaction, appId, results, stored) => {
  const runs = await transaction
    .select({ id: syncRuns.id, trigger: syncRuns.trigger })
    .from(syncRuns)
    .where(
      and(
        inArray(syncRuns.status, ACTIVE),
        or(
          inArray(syncRuns.id, [...results.keys()]),
          stored && isServedBy(transaction, appId, stored),
        ),
      ),
    )
    .orderBy(asc(syncRuns.id))
    .for("no key update");
  for (const { id, trigger } of runs) {
    const own = results.get(id);
    const result = own ?? {
      ...({ status: "succeeded", deferredReason: null, expectedAt: null } as const),
      durationMs: stored?.durationMs ?? null,
    };
    const { rowCount } = await transaction
      .update(syncRunItems)
      .set(result)
      .where(
        and(
          eq(syncRunItems.runId, id),
          eq(syncRunItems.appId, appId),
          inArray(syncRunItems.status, own ? ["running"] : WAITS),
        ),
      );
    if (!rowCount) continue;
    const isOwners = trigger === "manual" || trigger === "import";
    await transaction
      .update(syncRuns)
      .set({ ...(!own && { status: "running" as const }), ...changeOf(result.status, isOwners) })
      .where(eq(syncRuns.id, id));
  }
};

const NOW = sql`clock_timestamp()`;

function changeOf(status: ItemResult["status"], isOwners: boolean) {
  if (status === "succeeded") return { succeeded: sql`${syncRuns.succeeded} + 1` };
  if (status === "failed") return { failed: sql`${syncRuns.failed} + 1` };
  // Nobody starts an automatic sync again: the app comes at its next slot (ADR-0005).
  return isOwners
    ? { status: "running" as const }
    : { status: "stopped" as const, finishedAt: NOW };
}

/**
 * The items of these runs without a result. A purge that has one of them deletes it anyway, and to wait for it
 * could end in a deadlock, so those are left out.
 */
function isLeftIn(transaction: LockedTransaction, runIds: readonly string[]) {
  const { runId, appId } = syncRunItems;
  const left = transaction
    .select({ runId, appId })
    .from(syncRunItems)
    .where(and(inArray(runId, [...runIds]), inArray(syncRunItems.status, UNFINISHED)))
    .for("update", { skipLocked: true });
  return sql`(${runId}, ${appId}) in ${left}`;
}

/** As after a sync that was interrupted: the items wait, and the app comes at its next slot. */
const stopAutomaticRuns: RunStore["stopAutomaticRuns"] = async (transaction) => {
  const runs = await transaction
    .select({ id: syncRuns.id })
    .from(syncRuns)
    .where(
      and(inArray(syncRuns.trigger, ["scheduled", "webhook"]), inArray(syncRuns.status, ACTIVE)),
    )
    .orderBy(asc(syncRuns.id))
    .for("no key update");
  const ids = runs.map(({ id }) => id);
  await transaction
    .update(syncRuns)
    .set({ status: "stopped", finishedAt: NOW })
    .where(inArray(syncRuns.id, ids));
  await transaction
    .update(syncRunItems)
    .set({ status: "waiting" })
    .where(isLeftIn(transaction, ids));
};

/**
 * Ends every run that has nothing left to do. One transaction ends a run, so its caller alone reports it. The
 * search is not only for the runs of one app, because no item ends after the last app of a run was deleted.
 *
 * What did not end is dropped, and the total is what did, so that the counts add up.
 */
const endFinishedRuns: RunStore["endFinishedRuns"] = async (transaction) => {
  const runs = await transaction
    .select({ id: syncRuns.id })
    .from(syncRuns)
    .where(and(inArray(syncRuns.status, ACTIVE), sql`not ${hasWork(transaction)}`))
    .orderBy(asc(syncRuns.id))
    // Who holds a run ends it.
    .for("no key update", { skipLocked: true });
  const ids = runs.map(({ id }) => id);
  if (ids.length === 0) return [];
  await transaction.delete(syncRunItems).where(isLeftIn(transaction, ids));
  return transaction
    .update(syncRuns)
    .set({
      status: "completed",
      total: sql`${syncRuns.succeeded} + ${syncRuns.failed}`,
      finishedAt: NOW,
    })
    .where(inArray(syncRuns.id, ids))
    .returning({
      trigger: syncRuns.trigger,
      total: syncRuns.total,
      failed: syncRuns.failed,
      durationMs:
        sql`greatest(0, round(extract(epoch from ${syncRuns.finishedAt} - ${syncRuns.startedAt}) * 1000))`.mapWith(
          Number,
        ),
    });
};

/** The run with its items, those first that need attention. A hidden app is not among them (R-007). */
const findRun: RunStore["findRun"] = async (db, runId, mostItems) => {
  const [found] = await db
    .select({ run: syncRuns, serverTime: NOW.mapWith(syncRuns.startedAt) })
    .from(syncRuns)
    .where(eq(syncRuns.id, runId));
  if (!found) return undefined;
  const items = await db
    .select({
      appId: syncRunItems.appId,
      name: sql<string>`${apps.ownerLogin} || '/' || ${apps.name}`,
      status: syncRunItems.status,
      errorCode: syncRunItems.errorCode,
      deferredReason: syncRunItems.deferredReason,
      expectedAt: syncRunItems.expectedAt,
      durationMs: syncRunItems.durationMs,
    })
    .from(syncRunItems)
    .innerJoin(apps, and(eq(apps.id, syncRunItems.appId), eq(apps.visibility, "visible")))
    .where(eq(syncRunItems.runId, runId))
    .orderBy(
      sql`array_position(array['failed', 'running', 'deferred', 'waiting'], ${syncRunItems.status})`,
      sql`lower(${apps.ownerLogin} || '/' || ${apps.name})`,
    )
    .limit(mostItems);
  return { ...found.run, serverTime: found.serverTime, items };
};

/** The apps whose sync failed, and in a stopped run also those that it did not reach. */
const findRetriable: RunStore["findRetriable"] = async (db, runId) => {
  const rows = await db
    .select({ appId: syncRunItems.appId })
    .from(syncRunItems)
    .innerJoin(syncRuns, eq(syncRuns.id, syncRunItems.runId))
    .where(
      and(
        eq(syncRunItems.runId, runId),
        sql`(${syncRunItems.status} = 'failed'
          or (${syncRuns.status} = 'stopped' and ${inArray(syncRunItems.status, UNFINISHED)}))`,
      ),
    );
  return rows.map(({ appId }) => appId);
};

/**
 * The active runs of the owner. An import goes first and then "Refresh all", so that the refresh of one app
 * does not hide their progress.
 */
const findOwnersRun: RunStore["findOwnersRun"] = async (db) => {
  const [run] = await db
    .select()
    .from(syncRuns)
    .where(
      and(
        inArray(syncRuns.trigger, ["import", "manual"]),
        inArray(syncRuns.status, ACTIVE),
        // `coalesce` keeps the database from starting with the items of every app, which are those of 14 days.
        sql`coalesce(${hasWork(db)}, false)`,
      ),
    )
    .orderBy(asc(syncRuns.trigger), asc(syncRuns.scope), asc(syncRuns.startedAt))
    .limit(1);
  return run;
};

export const runStore: RunStore = {
  holdApp,
  startItems,
  insertRun,
  storeResults,
  endFinishedRuns,
  stopAutomaticRuns,
  findRun,
  findRetriable,
  findOwnersRun,
};
