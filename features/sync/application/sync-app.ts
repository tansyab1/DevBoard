import "server-only";
import { and, eq, inArray, sql } from "drizzle-orm";
import { storeWaitingState } from "@/features/inbox/application";
import {
  applyAppSettings,
  prepareDocuments,
  storeDocuments,
} from "@/features/repo-content/application";
import { queueStarBackfill, startTrends } from "@/features/trends/application";
import { recordUsageEvent } from "@/features/usage/application";
import type { Database } from "@/platform/db";
import {
  InstanceLockTimeoutError,
  type LockedTransaction,
  type writeWithLock,
} from "@/platform/db/instance-lock";
import {
  apps,
  githubConnection,
  instanceState,
  ownerProfile,
  repoDocuments,
} from "@/platform/db/schema";
import { GatewayError, type GithubGateway } from "@/platform/github/gateway";
import {
  readActivity,
  readActivityItem,
  readFirstSync,
  type ActivityItem,
  type ActivityOptions,
  type OwnerAccount,
} from "@/platform/github/graphql";
import {
  readDefaultBranch,
  requireRepository,
  type DefaultBranch,
  type KnownPath,
} from "@/platform/github/graphql/repository";
import {
  readMilestones,
  readNewestItem,
  readReleases,
  readRepository,
  type Milestone,
  type NewestItem,
  type Probed,
  type Release,
  type RepositoryFacts,
} from "@/platform/github/reads";
import { TokenError } from "@/platform/github/tokens";
import type { Validator } from "@/platform/github/validators";
import { JobFailure, JOBS, type Jobs, type SharedPurpose } from "@/platform/jobs";
import { createParseBudget, type ParseBudget } from "@/platform/markdown";
import type { Logger } from "@/platform/logging";
import { metrics } from "@/platform/metrics";
import type { SyncErrorCode } from "../domain/error-state";
import { hasMoved } from "../domain/moved";
import { isDue, isFullPassDue } from "../domain/slots";
import type { FinishedSync, ResultWriter } from "./record-result";
import type { createSyncRuns, RunItemEnd, RunningItems, Trigger } from "./runs";

/*
 * Syncs one app (ADR-0005): the reads, then one transaction that stores all of it or nothing. However it
 * ends, the result is stored with the app and with the runs that wait for it.
 */

type Transaction = LockedTransaction<"key share">;
type ItemKey = Pick<ActivityItem, "kind" | "number">;

/** Is `SyncStart` of `infrastructure/store.ts`. */
interface Start {
  readonly appId: string;
  readonly githubRepoId: number;
  readonly repository: { readonly owner: string; readonly name: string };
  readonly startedAt: Date;
  readonly lastSyncedAt: Date | null;
  readonly lastFullSyncAt: Date | null;
  readonly lastAttemptAt: Date | null;
  readonly dataGeneration: number;
  readonly validators: Readonly<
    Partial<Record<"repository" | "issues" | "releases" | "milestones", Validator>>
  >;
}

/** Is `SyncResult` of `infrastructure/store.ts`. */
interface Result {
  readonly repository: Probed<RepositoryFacts>;
  readonly branch?: {
    readonly lastCommitAt: Date | null;
    readonly commits: number;
    readonly openIssues: number;
  };
  readonly issues: {
    readonly probe: Probed<NewestItem | null>;
    readonly changedSince: Date | null;
    readonly items: readonly ActivityItem[];
    readonly gone: readonly ItemKey[];
  };
  readonly releases: Probed<readonly Release[]>;
  readonly milestones?: Probed<readonly Milestone[]>;
}

type StoreJob = Pick<SyncJob, "signal" | "write"> & {
  readonly budget: ParseBudget;
  readonly isFullPass?: boolean;
  readonly afterNotes?: () => Promise<void>;
};
/** Are functions of `infrastructure/store.ts`. */
interface SyncStore<S extends Start> {
  readonly readSyncStart: (db: Database, appId: string) => Promise<S | null>;
  readonly readOpenItems: (db: Database, appId: string) => Promise<readonly ItemKey[]>;
  readonly storeSync: (
    db: Database,
    start: S,
    result: Result,
    alongside: (transaction: Transaction) => Promise<void>,
    job: StoreJob,
  ) => Promise<{ readonly outcome: "stored" } | { readonly outcome: "discarded"; reason: string }>;
}

export interface SyncDependencies<S extends Start> {
  readonly database: Database;
  readonly gateway: GithubGateway;
  readonly jobs: Pick<Jobs, "send">;
  readonly log: Pick<Logger, "error">;
  /** Milliseconds that only go up. */
  readonly clock: { readonly now: () => number };
  readonly store: SyncStore<S>;
  readonly results: ResultWriter<S>;
  readonly runs: Pick<ReturnType<typeof createSyncRuns>, "startItems" | "endItems">;
}

export interface SyncJob {
  readonly appId: string;
  /**
   * What the queue and the priority of the job say. `scheduled` is only for `app-sync-scheduled`: such a job
   * ends if the app is not due any more, and only it makes the daily full pass.
   */
  readonly purpose: "scheduled" | SharedPurpose;
  readonly signal: AbortSignal;
  /** Of the job: it refuses once `signal` has ended the work. */
  readonly write: typeof writeWithLock;
}

// --- What is known before the first request ------------------------------------------------------

const MINUTE_MS = 60_000;
/** ADR-0005, "Up to where issues and pull requests are read". */
const OVERLAP_MS = 10 * MINUTE_MS;
/** From this number of failures in a row on, each request has one attempt (ADR-0005). */
const FAILURES_WITHOUT_RETRY = 3;

/** By the clock of the database, as all times of an app are. `undefined` if the app is gone. */
async function readPlan(db: Database, appId: string) {
  const [found] = await db
    .select({
      nextSyncAt: apps.nextSyncAt,
      now: sql`clock_timestamp()`.mapWith(apps.nextSyncAt),
      intervalMinutes: instanceState.syncIntervalMinutes,
      consecutiveFailures: apps.consecutiveFailures,
      owner: { id: ownerProfile.githubUserId, login: ownerProfile.login },
    })
    .from(apps)
    .crossJoin(instanceState)
    .crossJoin(ownerProfile)
    .where(eq(apps.id, appId));
  return found;
}

/** From the one that may use most of the budget. */
const BY_BUDGET: readonly Trigger[] = ["manual", "import", "webhook", "scheduled"];

/**
 * Who pays: the job or a run that waits for the app, whichever may use more. The runs alone do not say it: an
 * unhide has the priority of a manual refresh (ADR-0007), and no run.
 */
const purposeOfSync = (job: SyncJob["purpose"], trigger: Trigger): Trigger =>
  BY_BUDGET.indexOf(job) < BY_BUDGET.indexOf(trigger) ? job : trigger;

// --- The reads -----------------------------------------------------------------------------------

/** ADR-0005: the sources of a roadmap that come before milestones and need no look into the file. */
const ROADMAP_FILES: readonly KnownPath[] = [
  "ROADMAP.md",
  "docs/roadmap.md",
  "docs/product/roadmap.md",
];
const NO_VALIDATOR: Validator = { etag: null, lastModified: null };

interface Source {
  readonly database: Database;
  readonly gateway: GithubGateway;
  readonly store: Pick<SyncStore<Start>, "readOpenItems">;
}
type ReadPlan = Pick<ActivityOptions, "purpose" | "mayRetry" | "signal"> & {
  readonly owner: OwnerAccount;
  readonly isFullPass: boolean;
};

async function hasRoadmapFile(db: Database, appId: string, branch: DefaultBranch | null) {
  if (branch) return ROADMAP_FILES.some((path) => branch.files[path] !== null);
  const isRoadmap = and(
    eq(repoDocuments.appId, appId),
    inArray(repoDocuments.path, [...ROADMAP_FILES]),
  );
  return (await db.$count(repoDocuments, isRoadmap)) > 0;
}

/**
 * GraphQL can be behind REST. Then the probe has seen a push that this read lacks, and its validator would hide
 * that from the next sync. The commit does not show it, because the push can have been to another branch.
 */
function withoutLatePush(
  probe: Probed<RepositoryFacts>,
  branch: DefaultBranch | null,
): Probed<RepositoryFacts> {
  if (!branch || !probe.isChanged || !probe.data.pushedAt) return probe;
  const isBehind = !branch.pushedAt || branch.pushedAt < probe.data.pushedAt;
  return isBehind ? { ...probe, validator: NO_VALIDATOR } : probe;
}

/** `null` means that all open items are read. */
function limitOf({ lastSyncedAt, startedAt }: Start, isFullPass: boolean): Date | null {
  // A time after the start is from before the clock was set back, so it says nothing.
  if (isFullPass || !lastSyncedAt || lastSyncedAt > startedAt) return null;
  return new Date(lastSyncedAt.getTime() - OVERLAP_MS);
}

/** What changed since the limit. Without one, also every stored open item that the list lacks, by its number. */
async function readItems(
  { database, gateway, store }: Source,
  { appId }: Start,
  options: ActivityOptions,
  changedSince: Date | null,
): Promise<Pick<Result["issues"], "items" | "gone">> {
  const items = await readActivity(gateway, { ...options, changedSince });
  if (changedSince) return { items, gone: [] };
  const isRead = ({ kind, number }: ItemKey) =>
    items.some((item) => item.kind === kind && item.number === number);
  const missing = (await store.readOpenItems(database, appId)).filter((item) => !isRead(item));
  const found: ActivityItem[] = [];
  const gone: ItemKey[] = [];
  // One after the other, as GitHub recommends.
  for (const key of missing) {
    const item = await readActivityItem(gateway, { ...options, ...key });
    if (item) found.push(item);
    else gone.push(key);
  }
  return { items: [...items, ...found], gone };
}

const NOT_FOUND = 404;
const isNotFound = (error: unknown): error is GatewayError =>
  error instanceof GatewayError && error.code === "not_found";
/** GitHub has no such repository, or not for DevBoard. Only this gives `access_revoked` (R-036). */
class RepositoryGoneError extends Error {
  override readonly name = "RepositoryGoneError";
}

/** The repository, and what the other reads need, because their links have the name of now. */
async function probeRepository(
  gateway: GithubGateway,
  { appId, githubRepoId: repositoryId, repository: stored }: Start,
  { purpose, mayRetry, signal }: ReadPlan,
  validator?: Validator,
) {
  const common = { purpose, mayRetry, signal };
  const probe = await readRepository(gateway, {
    ...common,
    repositoryId,
    repository: { appId, ...stored },
    validator,
  }).catch((error: unknown) => {
    throw isNotFound(error) && error.status === NOT_FOUND ? new RepositoryGoneError() : error;
  });
  const { owner, name } = probe.isChanged ? probe.data : stored;
  return { probe, options: { ...common, repository: { appId, owner, name }, repositoryId } };
}

const branchResult = (branch: DefaultBranch): Pick<Result, "branch"> => ({
  branch: {
    lastCommitAt: branch.lastCommit?.at ?? null,
    commits: branch.commits,
    openIssues: branch.openIssues,
  },
});

/**
 * The item that changed last, for a sync that reads all of them and does not ask for it. Without a validator, the
 * next sync asks and reads again. The next scheduled one is a full pass, so it does that anyway.
 */
const NOT_PROBED: Probed<null> = { isChanged: true, data: null, validator: NO_VALIDATOR };

/**
 * The first sync of an app: everything, in as few requests as possible, because the import has to read many apps
 * in 2 minutes (R-005).
 */
async function readEverything(source: Source, start: Start, plan: ReadPlan) {
  const { database, gateway } = source;
  const { appId } = start;
  const { probe, options } = await probeRepository(gateway, start, plan);
  const releases = await readReleases(gateway, options);
  // REST answers do not say whose they are. This read checks the ID, so it comes after them.
  const { branch, items } = await readFirstSync(gateway, {
    ...options,
    owner: plan.owner,
  });
  const milestones = (await hasRoadmapFile(database, appId, branch))
    ? undefined
    : await readMilestones(gateway, options);
  if (milestones) await requireRepository(gateway, options);

  const result: Result = {
    repository: withoutLatePush(probe, branch),
    ...branchResult(branch),
    // Nothing is stored yet, so no stored item can be gone.
    issues: { probe: NOT_PROBED, changedSince: null, items, gone: [] },
    releases,
    ...(milestones && { milestones }),
  };
  return { result, documents: { ...options, appId, branch } };
}

/** The probes, then only what has changed. */
async function readChanges(source: Source, start: Start, plan: ReadPlan) {
  const { database, gateway } = source;
  const { appId } = start;
  const { owner, isFullPass } = plan;
  const known: Start["validators"] = isFullPass ? {} : start.validators;
  const { probe, options } = await probeRepository(gateway, start, plan, known.repository);

  const newest = await readNewestItem(gateway, { ...options, validator: known.issues });
  const isChanged = probe.isChanged || newest.isChanged;
  const branch = isChanged ? await readDefaultBranch(gateway, options) : null;
  const releases = await readReleases(gateway, { ...options, validator: known.releases });
  // A closed issue or a push changes the milestones too, so "not changed" would not be believed then.
  const milestones = (await hasRoadmapFile(database, appId, branch))
    ? undefined
    : await readMilestones(gateway, {
        ...options,
        validator: isChanged ? undefined : known.milestones,
      });
  // REST answers do not say whose they are, and another repository can have got the name meanwhile. The reads
  // of the items check the ID. So they come last, and only without them it needs a query of its own.
  const changedSince = limitOf(start, isFullPass);
  const changes = newest.isChanged
    ? await readItems(source, start, { ...options, owner }, changedSince)
    : { items: [], gone: [] };
  if (!newest.isChanged && (releases.isChanged || milestones?.isChanged)) {
    await requireRepository(gateway, options);
  }

  const result: Result = {
    repository: withoutLatePush(probe, branch),
    ...(branch && branchResult(branch)),
    issues: { probe: newest, changedSince, ...changes },
    releases,
    ...(milestones && { milestones }),
  };
  return { result, documents: { ...options, appId, branch } };
}

const hasChanges = ({ repository, issues, releases, milestones }: Result): boolean =>
  [repository, issues.probe, releases, milestones].some((probe) => probe?.isChanged);

// --- How it ends ---------------------------------------------------------------------------------

/** What is stored after a sync, besides its data. */
interface Ending {
  /** With the app. Not for a sync whose app or instance is not the same any more. */
  readonly sync?: FinishedSync;
  readonly item: UntimedEnd;
  /** Whether its data was stored. */
  readonly isStored?: boolean;
  /** Whether `installation-reconcile` has to look for the repository. */
  readonly isLost?: boolean;
}
/** Without the duration, which is known only at the end. */
type Untimed<E> = E extends unknown ? Omit<E, "durationMs"> : never;
type UntimedEnd = Untimed<RunItemEnd>;

const failure = (code: SyncErrorCode, isAppFailure = true): Ending => ({
  sync: { kind: "failed", isAppFailure, code },
  item: { kind: "failed", errorCode: code },
});
const NO_TOKEN: Ending = {
  sync: { kind: "no_token" },
  item: { kind: "failed", errorCode: "connection_error" },
};
/** Nothing is known about the app, so the item waits and the app stays due. */
const INTERRUPTED: Ending = { item: { kind: "interrupted" } };
/**
 * Assumed until the user has decided: a new name that another app still has is no failure of the app, which
 * waits for its next slot. For the owner the sync has failed, because it would never end otherwise.
 */
const NAME_TAKEN: Ending = {
  sync: { kind: "no_room" },
  item: { kind: "failed", errorCode: "github_error" },
  isLost: true,
};

/** A result that was not stored, by why. */
function endOfDiscarded(reason: string): Ending {
  if (reason === "name_taken") return NAME_TAKEN;
  // The later sync has stored newer data, so the runs of this one have what they asked for.
  if (reason === "newer_sync") return { item: { kind: "succeeded" } };
  // Deleted, purged or hidden: the items of such an app are no work any more. Or the reconcile has stored another
  // name: then the items wait, and the app is still due.
  return INTERRUPTED;
}

function endOfGatewayError(error: GatewayError, trigger: Trigger): Ending {
  const { code, expectedAt, isAppFailure } = error;
  const deferred = (reason: "budget" | "rate_limit"): UntimedEnd =>
    expectedAt ? { kind: "deferred", reason, expectedAt } : INTERRUPTED.item;
  switch (code) {
    case "github_unavailable":
      return { sync: { kind: "paused" }, item: { kind: "outage" } };
    case "rate_limited":
      return { sync: { kind: "paused" }, item: deferred("rate_limit") };
    case "not_tested":
      // Not DevBoard's connection to GitHub, but DevBoard itself could not make the test. The owner hears that
      // at once. Everybody else's item waits for the next try.
      return {
        sync: { kind: "paused" },
        item:
          trigger === "manual" ? { kind: "failed", errorCode: "internal_error" } : INTERRUPTED.item,
      };
    case "no_budget":
      return { sync: { kind: "no_room" }, item: deferred("budget") };
    case "token_refused":
      return NO_TOKEN;
    case "timeout":
    case "invalid_response":
      return failure(code, isAppFailure);
    case "invalid_request":
      return failure("internal_error", isAppFailure);
    case "not_found":
      // Without a 404, it is not the thing that is missing: another repository has the name, or GraphQL does
      // not know the repository any more.
      return { ...failure("github_error", isAppFailure), isLost: error.status !== NOT_FOUND };
    default:
      return failure("github_error", isAppFailure);
  }
}

function endOfError(error: unknown, signal: AbortSignal, trigger: Trigger): Ending {
  if (signal.aborted) {
    // The deadline of the job is a failure of the app. The other reason is that the worker stops.
    const isLate = signal.reason instanceof JobFailure && signal.reason.code === "timeout";
    return isLate ? failure("timeout") : INTERRUPTED;
  }
  if (error instanceof RepositoryGoneError) return { ...failure("access_revoked"), isLost: true };
  if (error instanceof GatewayError) return endOfGatewayError(error, trigger);
  if (error instanceof TokenError) return NO_TOKEN;
  // A deletion takes long. Nothing was written, and nothing is wrong with the app.
  if (error instanceof InstanceLockTimeoutError) return INTERRUPTED;
  return failure("internal_error");
}

/** The gateway has logged its own errors, and `runJob()` logs that the job was ended. */
const isExplained = (error: unknown, signal: AbortSignal): boolean =>
  error === signal.reason ||
  error instanceof RepositoryGoneError ||
  error instanceof GatewayError ||
  error instanceof TokenError;

// --- The sync ------------------------------------------------------------------------------------

/** A status that was found while the sync was reading. The store then rolls back (R-003). */
async function assertAllowed(transaction: Transaction): Promise<void> {
  const isExcess = eq(githubConnection.status, "excess_permissions");
  const isRefused = (await transaction.$count(githubConnection, isExcess)) > 0;
  if (isRefused) throw new TokenError("excess_permissions");
}

/** For what comes after the last parse has got its turn: a parse of each worker of both queues at most, and the store. */
const AFTER_PARSES_MS = 70_000;
/**
 * From then on, a sync leaves its texts to the next one, whoever has used the time. With four apps of slow texts at
 * once, each parses about 10 texts and not 12. Then a text can be left more often than once in a row, if all texts
 * of the app also change before every sync.
 */
const PARSES_END_MS = JOBS.appSync.deadlineSeconds * 1_000 - AFTER_PARSES_MS;

/** Reads and stores. If a request fails, this fails too, and nothing is stored. */
async function readAndStore<S extends Start>(
  { database, gateway, jobs, store, results }: SyncDependencies<S>,
  start: S,
  plan: ReadPlan,
  job: StoreJob,
): Promise<Ending> {
  const { appId } = start;
  const { isFullPass } = plan;
  const read = start.lastSyncedAt ? readChanges : readEverything;
  const { result, documents } = await read({ database, gateway, store }, start, plan);
  const { repository } = result;
  // Also after a sync without a change, because the pipeline can have a new version (NR-010).
  let prepared = await prepareDocuments(database, gateway, {
    ...documents,
    budget: job.budget,
    hasNewReleases: result.releases.isChanged,
    isFullPass,
    isMoved: repository.isChanged && hasMoved(start.repository, repository.data),
  });
  const alongside = async (transaction: Transaction) => {
    await assertAllowed(transaction);
    await storeDocuments(transaction, prepared);
    await applyAppSettings(transaction, { appId });
    const observations = result.issues.items.map(observationOf);
    await storeWaitingState(transaction, { appId, observations });
    await results.writeResult(transaction, start, { kind: "succeeded", isFullPass });
    // Jobs come last (plan.md §4.2). This one is only for the first sync (ADR-0005).
    await startTrends(transaction, { appId, jobs });
    if (hasChanges(result)) await jobs.send(transaction, JOBS.appEnrich, { appId });
    if (isFullPass) await queueStarBackfill(transaction, { appId, jobs });
  };
  const stored = await store.storeSync(database, start, result, alongside, {
    ...job,
    isFullPass,
    afterNotes: async () => {
      prepared = (await prepared.finish?.()) ?? prepared;
    },
  });
  return stored.outcome === "stored"
    ? { item: { kind: "succeeded" }, isStored: true }
    : endOfDiscarded(stored.reason);
}

const observationOf = ({ kind, number, readyAt, firstOwnerResponseAt }: ActivityItem) => {
  return { kind, number, readyAt, firstOwnerResponseAt };
};

/** After everything else, because an event has a transaction of its own. A pause gives none. */
async function tell(
  database: Database,
  { appId, generation, trigger }: RunningItems,
  { sync, item, isStored = false }: Ending,
  durationMs: number,
): Promise<void> {
  const isFailed = item.kind === "failed";
  if (sync?.kind === "paused" || !(isStored || isFailed)) return;
  metrics.syncEnded({ trigger, seconds: durationMs / 1_000, isFailed });
  const fields = { appId, trigger, durationMs };
  await recordUsageEvent(database, {
    generation,
    event: isFailed
      ? { name: "sync_failed", fields: { ...fields, reason: item.errorCode } }
      : { name: "sync_completed", fields },
  });
}

/**
 * Fails only if the result could not be stored, or if the signal has ended the work. A failed sync is no failed
 * job: its result is stored with the app.
 *
 * Limits:
 * - If the worker dies after the result and before `endItems()`, the tick starts an item of the owner again. That
 *   is a second sync with its own requests, so its failure counts as a second one.
 * - An app can have one sync in each queue at the same time. An older failure can then overwrite a newer end
 *   that wrote no `last_attempt_at` (`no_token`, `no_room`).
 * - A failure that does not count (R-032) leaves the app due, so it is tried every minute while that lasts.
 * - A sync that kills the worker is never counted, because nothing is left to record it.
 */
async function syncApp<S extends Start>(deps: SyncDependencies<S>, job: SyncJob): Promise<void> {
  const { database, clock, log, store, results, runs } = deps;
  const { appId, signal } = job;
  const budget = createParseBudget(clock, clock.now() + PARSES_END_MS);
  const isScheduled = job.purpose === "scheduled";
  const plan = await readPlan(database, appId);
  if (!plan || (isScheduled && !isDue(plan))) return;
  // Before the first request, because its time becomes `last_synced_at`.
  const start = await store.readSyncStart(database, appId);
  if (!start) return;
  const generation = start.dataGeneration;
  const automatic = isScheduled ? "scheduled" : "webhook";
  const running = await runs.startItems(database, { appId, generation, automatic });
  if (!running) return;

  const startedAt = clock.now();
  const readPlanned: ReadPlan = {
    owner: plan.owner,
    purpose: purposeOfSync(job.purpose, running.trigger),
    mayRetry: plan.consecutiveFailures < FAILURES_WITHOUT_RETRY,
    isFullPass: isScheduled && isFullPassDue(start.lastFullSyncAt, start.startedAt),
    signal,
  };
  const ending = await readAndStore(deps, start, readPlanned, { ...job, budget }).catch(
    (error: unknown) => {
      // The error of a statement holds its parameters. The logger leaves them out, and nothing else gets it.
      if (!isExplained(error, signal)) log.error("a sync failed", { appId }, error);
      return endOfError(error, signal, running.trigger);
    },
  );
  const durationMs = Math.round(clock.now() - startedAt);
  let isDiscarded = false;
  try {
    if (ending.sync) {
      const recorded = await results.recordResult(database, start, ending.sync);
      isDiscarded = recorded.outcome === "discarded";
    }
  } finally {
    // Otherwise the tick would start an item of the owner again every minute.
    const end = { ...ending.item, durationMs } as RunItemEnd;
    await runs.endItems(database, running, end, ending.isStored);
  }
  if (ending.isLost) {
    await job.write(database, { lock: "key share", generation }, (transaction) =>
      deps.jobs.send(transaction, JOBS.installationReconcile, null),
    );
  }
  // Nothing of the app shows such an end: a newer sync has stored its own, or the app is hidden or gone.
  if (!isDiscarded) await tell(database, running, ending, durationMs);
  signal.throwIfAborted();
}

/** The worker hands in the store, because this layer must not know it. */
export const createAppSync =
  <S extends Start>(deps: SyncDependencies<S>) =>
  (job: SyncJob): Promise<void> =>
    syncApp(deps, job);
