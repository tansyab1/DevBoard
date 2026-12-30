import "server-only";
import { z } from "zod";
import { recordUsageEvent } from "@/features/usage/application";
import type { Database } from "@/platform/db";
import {
  readInstanceState,
  writeWithLock,
  type LockedTransaction,
} from "@/platform/db/instance-lock";
import type { components } from "@/platform/http/api-types.gen";
import type { syncRunItems, syncRuns } from "@/platform/db/schema";
import { startSyncRun } from "./ports/start-run";

type Schemas = components["schemas"];
type SyncRun = Schemas["SyncRun"];
type ActiveRun = NonNullable<Schemas["SyncStatus"]["activeRun"]>;
type RunRow = typeof syncRuns.$inferSelect;
type ItemRow = typeof syncRunItems.$inferSelect;
export type Trigger = RunRow["trigger"];

export interface RunKey {
  readonly id: string;
  readonly trigger: Trigger;
}
/** The runs that one sync of an app works for. */
export interface RunningItems {
  readonly appId: string;
  /** `dataGeneration` of the start of the sync. */
  readonly generation: number;
  /** The most important one, for the events of the sync. */
  readonly trigger: Trigger;
  readonly runs: readonly RunKey[];
  /**
   * The owner's runs that the app was still to do in when the sync started. What the owner asks for later needs
   * newer data. The runs themselves say it, because the clock can be set back.
   */
  readonly openRuns: readonly string[];
}

/** What an item gets when its sync has ended. */
export type ItemResult = { readonly durationMs: number | null } & (
  | { readonly status: "succeeded" | "waiting" }
  | { readonly status: "failed"; readonly errorCode: Schemas["SyncErrorCode"] }
  | {
      readonly status: "deferred";
      readonly deferredReason: NonNullable<ItemRow["deferredReason"]>;
      readonly expectedAt: Date;
    }
);
/** A sync that has stored its app, for the items that it did not work for. */
export interface StoredSync {
  /** Runs in which the app may wait. */
  readonly runIds: readonly string[];
  readonly durationMs: number;
}
export type EndedRun = Pick<RunRow, "trigger" | "total" | "failed"> & {
  readonly durationMs: number;
};

/** The rows of the runs: `features/sync/infrastructure/runs.ts`. */
export interface RunStore {
  /** From here on a deletion of the app waits. `false` if there is nothing to sync: it is gone or hidden. */
  readonly holdApp: (tx: LockedTransaction, appId: string) => Promise<boolean>;
  readonly startItems: (
    tx: LockedTransaction,
    appId: string,
    triggers: readonly Trigger[],
  ) => Promise<readonly RunKey[]>;
  readonly findOpenRuns: (tx: LockedTransaction, appId: string) => Promise<string[]>;
  readonly insertRun: (
    tx: LockedTransaction,
    run: Pick<RunRow, "trigger" | "scope" | "status">,
    appIds: readonly string[],
  ) => Promise<string>;
  readonly storeResults: (
    tx: LockedTransaction,
    appId: string,
    results: ReadonlyMap<string, ItemResult>,
    stored?: StoredSync,
  ) => Promise<void>;
  readonly endFinishedRuns: (tx: LockedTransaction) => Promise<readonly EndedRun[]>;
  readonly stopAutomaticRuns: (tx: LockedTransaction) => Promise<void>;
  readonly findRun: (
    db: Reader,
    runId: string,
    mostItems: number,
  ) => Promise<
    | (RunRow & {
        /** The clock of the database. */
        readonly serverTime: Date;
        readonly items: readonly (Omit<ItemRow, "runId"> & { readonly name: string })[];
      })
    | undefined
  >;
  readonly findRetriable: (db: Reader, runId: string) => Promise<string[]>;
  readonly findOwnersRun: (db: Reader) => Promise<RunRow | undefined>;
}
type Reader = Pick<Database, "select">;

/** From the most important one. */
const TRIGGERS: readonly Trigger[] = ["manual", "import", "webhook", "scheduled"];

/**
 * Marks the items of an app as running, before its sync asks GitHub. A sync in `app-sync` works for every
 * run of the owner that waits for the app. `automatic` is the trigger if there is none: `scheduled` in the
 * queue `app-sync-scheduled`, otherwise `webhook`. Then the sync gets a run of its own.
 *
 * `null` if the app is gone or hidden, or everything was deleted since the start of the work.
 */
async function startItems(
  store: RunStore,
  db: Database,
  {
    appId,
    generation,
    automatic,
  }: {
    readonly appId: string;
    readonly generation: number;
    readonly automatic: "scheduled" | "webhook";
  },
): Promise<RunningItems | null> {
  const triggers = TRIGGERS.filter((trigger) =>
    automatic === "scheduled" ? trigger === "scheduled" : trigger !== "scheduled",
  );
  const started = await writeWithLock(db, { lock: "key share", generation }, async (tx) => {
    if (!(await store.holdApp(tx, appId))) return { runs: [], openRuns: [] };
    const openRuns = await store.findOpenRuns(tx, appId);
    const runs = await store.startItems(tx, appId, triggers);
    if (runs.length > 0) return { runs, openRuns };
    const run = { trigger: automatic, scope: "app", status: "running" } as const;
    const id = await store.insertRun(tx, run, [appId]);
    return { runs: [{ id, trigger: automatic }], openRuns };
  });
  if (started.outcome === "refused") return null;
  const { runs, openRuns } = started.value;
  const trigger = TRIGGERS.find((one) => runs.some((run) => run.trigger === one));
  return trigger ? { appId, generation, trigger, runs, openRuns } : null;
}

/** How the sync of an app ended, for its items. */
export type RunItemEnd =
  | { readonly kind: "succeeded"; readonly durationMs: number }
  | {
      readonly kind: "failed";
      readonly errorCode: Schemas["SyncErrorCode"];
      readonly durationMs: number;
    }
  /** No room in the budget, or a rate-limit pause. The tick starts the item again when there is room. */
  | {
      readonly kind: "deferred";
      readonly reason: "budget" | "rate_limit";
      readonly expectedAt: Date;
    }
  /** The breaker is open. A manual refresh fails at once, an import waits (ADR-0005, "Pauses"). */
  | { readonly kind: "outage"; readonly durationMs: number }
  /** Nothing is known about the app, for example because the worker stops. The tick starts it again. */
  | { readonly kind: "interrupted" };

const WAITING = { status: "waiting", durationMs: null } as const;

function resultOf(end: RunItemEnd, trigger: Trigger): ItemResult {
  switch (end.kind) {
    case "succeeded":
      return { status: "succeeded", durationMs: end.durationMs };
    case "failed":
      return { status: "failed", errorCode: end.errorCode, durationMs: end.durationMs };
    case "deferred":
      return {
        status: "deferred",
        deferredReason: end.reason,
        expectedAt: end.expectedAt,
        durationMs: null,
      };
    case "outage":
      return trigger === "manual"
        ? { status: "failed", errorCode: "github_unavailable", durationMs: end.durationMs }
        : WAITING;
    case "interrupted":
      return WAITING;
  }
}

/**
 * Stores how the sync of an app ended, and ends every run that has nothing left to do. `false` if everything
 * was deleted since the start; then nothing is stored.
 *
 * If the sync has stored the app (`isStored`), the items that wait for it in the owner's other runs are done
 * too. Those of a run that is younger than the sync go on waiting.
 *
 * It has a transaction of its own, after the one of the result: runs are locked before the people that a
 * sync stores (plan.md §4.2). If the worker stops between the two, the tick starts the item again.
 */
async function endItems(
  store: RunStore,
  db: Database,
  { appId, generation, runs, openRuns }: RunningItems,
  end: RunItemEnd,
  isStored = false,
): Promise<boolean> {
  const results = new Map(runs.map(({ id, trigger }) => [id, resultOf(end, trigger)]));
  const stored =
    end.kind === "succeeded" && isStored
      ? { runIds: openRuns, durationMs: end.durationMs }
      : undefined;
  const written = await writeWithLock(db, { lock: "key share", generation }, async (tx) => {
    // A purge has the app and then takes its items in any order, so this would deadlock with it.
    await store.holdApp(tx, appId);
    await store.storeResults(tx, appId, results, stored);
    return store.endFinishedRuns(tx);
  });
  if (written.outcome === "refused") return false;
  await recordEnds(db, generation, written.value);
  return true;
}

/**
 * After the commit, so that an end that is undone leaves no event. If the worker is killed in between, the
 * event is lost.
 */
async function recordEnds(db: Database, generation: number, ended: readonly EndedRun[]) {
  for (const { trigger, total, failed, durationMs } of ended) {
    if (trigger !== "import") continue;
    const fields = { repoCount: total, failedCount: failed, durationMs };
    await recordUsageEvent(db, { generation, event: { name: "import_completed", fields } });
  }
}

/**
 * Ends the runs that have nothing left to do, because their last apps were hidden or deleted. No sync ends for
 * them, so the tick calls this. It has a transaction of its own, because an app may not be locked after a run.
 */
async function endFinished(store: RunStore, db: Database, generation: number): Promise<void> {
  const written = await writeWithLock(db, { lock: "key share", generation }, store.endFinishedRuns);
  if (written.outcome === "written") await recordEnds(db, generation, written.value);
}

/**
 * Stops the automatic runs that a killed worker has left. Otherwise their apps would show "Syncing…" until
 * another sync of the same kind. Only for the start of the worker, before its first job: no sync runs then.
 * What the owner started goes on with the tick.
 */
async function stopLeftRuns(store: RunStore, db: Database): Promise<void> {
  const { dataGeneration: generation } = await readInstanceState(db);
  await writeWithLock(db, { lock: "key share", generation }, store.stopAutomaticRuns);
}

/** `null` for a sync that DevBoard started by itself. The API does not show it (architecture §6). */
function kindOf({ trigger, scope }: { trigger: Trigger; scope: "all" | "app" }) {
  if (trigger === "import") return "import";
  if (trigger !== "manual") return null;
  return scope === "all" ? "refresh_all" : "refresh_app";
}

const isId = (text: string): boolean => z.uuid().safeParse(text).success;

/** The contract allows no more. */
const MOST_ITEMS = 200;

/** Progress and result of a run of the owner, or `null`. The ID may be any text. */
async function read(
  store: RunStore,
  db: Reader,
  runId: string,
): Promise<{ readonly run: SyncRun; readonly serverTime: Date } | null> {
  const run = isId(runId) ? await store.findRun(db, runId, MOST_ITEMS) : undefined;
  const kind = run && kindOf(run);
  if (!kind) return null;
  const { id, status, total, succeeded, failed, serverTime } = run;
  const answer: SyncRun = {
    ...{ id, kind, status, total, succeeded, failed },
    startedAt: run.startedAt.toISOString(),
    finishedAt: run.finishedAt?.toISOString() ?? null,
    items: run.items.map((item) => ({
      ...item,
      expectedAt: item.expectedAt?.toISOString() ?? null,
    })),
  };
  return { run: answer, serverTime };
}

/** The run whose progress every page shows, or `null`. An automatic sync is never one (R-034). */
async function readActive(store: RunStore, db: Reader): Promise<ActiveRun | null> {
  const run = await store.findOwnersRun(db);
  const kind = run && kindOf(run);
  if (!kind) return null;
  return { id: run.id, kind, total: run.total, finished: run.succeeded + run.failed };
}

/**
 * Starts a refresh of one app, or without an ID of every visible one, inside the caller's transaction. The ID
 * may be any text. `null` if there is no such visible app. For the rest, see `startSyncRun`.
 */
async function refresh(tx: LockedTransaction, appId?: string): ReturnType<typeof startSyncRun> {
  if (appId === undefined) return startSyncRun(tx, { kind: "refresh_all", appIds: "visible" });
  return isId(appId) ? startSyncRun(tx, { kind: "refresh_app", appIds: [appId] }) : null;
}

/**
 * Starts a run for the apps that failed, inside the caller's transaction, or returns the matching run that is
 * still active. A stopped run is continued: what it did not reach counts too. `null` if the owner started no
 * such run, or if nothing is left to retry. For the jobs, see `startSyncRun`.
 */
async function retry(
  store: RunStore,
  tx: LockedTransaction,
  runId: string,
): ReturnType<typeof startSyncRun> {
  const run = isId(runId) ? await store.findRun(tx, runId, 0) : undefined;
  const kind = run && kindOf(run);
  if (!kind) return null;
  if (run.status === "queued" || run.status === "running") {
    return { runId, isNew: false, appIds: [] };
  }
  return startSyncRun(tx, { kind, appIds: await store.findRetriable(tx, runId) });
}

/** The callers in `app/` and `worker/` hand in the store. */
export function createSyncRuns(store: RunStore) {
  return {
    startItems: startItems.bind(null, store),
    endItems: endItems.bind(null, store),
    endFinished: endFinished.bind(null, store),
    stopLeftRuns: stopLeftRuns.bind(null, store),
    read: read.bind(null, store),
    readActive: readActive.bind(null, store),
    refresh,
    retry: retry.bind(null, store),
  };
}
