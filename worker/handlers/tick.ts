import { and, asc, eq, inArray, isNotNull, not, or, sql } from "drizzle-orm";
import { createSyncRuns } from "@/features/sync/application/runs";
import {
  deferItems,
  hasSharedJob,
  readWaitingItems,
  type WaitingItem,
} from "@/features/sync/application/waiting-items";
import { queueFor } from "@/features/sync/domain/retry";
import { isDue, isFullPassDue, isSlotReached, nextSlot } from "@/features/sync/domain/slots";
import { runStore } from "@/features/sync/infrastructure/runs";
import {
  recordFreshnessCheck,
  recordUsageEvent,
  type UsageEvent,
} from "@/features/usage/application";
import type { Database } from "@/platform/db";
import {
  InstanceStateMissingError,
  readInstanceState,
  type LockedTransaction,
} from "@/platform/db/instance-lock";
import { apps, githubConnection, instanceState, rateLimitState } from "@/platform/db/schema";
import { newRow, pay, refreshed, type LimitRow } from "@/platform/github/budget/shares";
import type { Purpose } from "@/platform/github/gateway";
import { JOBS, type JobHandler, type JobPriority, type Jobs } from "@/platform/jobs";
import type { WorkerContext } from "../context";
import { createTokenForgetter } from "../forget-token";

/** The requests of a sync that finds no change: its four probes, none of them with a `304` (ADR-0005). */
const SYNC_COST = 4;
/** The time between two ticks (ADR-0004). */
const TICK_MS = 60_000;

/** All that the tick reads of an app. */
const APP = {
  id: apps.id,
  syncSlot: apps.syncSlot,
  nextSyncAt: apps.nextSyncAt,
  lastAttemptAt: apps.lastAttemptAt,
  lastSyncedAt: apps.lastSyncedAt,
  lastFullSyncAt: apps.lastFullSyncAt,
  consecutiveFailures: apps.consecutiveFailures,
};
type App = Pick<typeof apps.$inferSelect, keyof typeof APP>;
/**
 * Not an app whose first sync has a job already, such as that of the import: it reads everything, so a second one
 * beside it would only cost requests (R-005). Without a job, for example when its item waits for the budget, the
 * app is in the list.
 */
const hasNoFirstSync = or(isNotNull(apps.lastSyncedAt), not(hasSharedJob(apps.id)));

/** By the clock of the database, as all times of an app are. */
interface Schedule {
  readonly intervalMinutes: number;
  readonly now: Date;
}

export interface TickInput extends Schedule {
  /** The visible ones, due or not, without those whose first sync has a job. */
  readonly apps: readonly App[];
  readonly waiting: readonly WaitingItem[];
  /** Takes the cost of one sync from the budget of this tick, if there is room. */
  readonly takeRoom: (purpose: Purpose) => boolean;
}

export interface TickPlan {
  /** For `app-sync-scheduled`, in the order of R-032 rule 8. */
  readonly scheduled: readonly string[];
  /** For `app-sync`, in the order of the app IDs (plan.md §4.2). */
  readonly shared: readonly { readonly appId: string; readonly priority: JobPriority }[];
  /** These wait for their slot. */
  readonly postponed: readonly App[];
  /** The waiting items that found no room. */
  readonly withoutRoom: readonly WaitingItem[];
}

/**
 * The budget as this tick sees it. No request leaves here, so nothing is stored: each sync pays its own
 * requests. Expects a refreshed row.
 */
export function createRoom(limits: LimitRow, now: number) {
  let row = limits;
  const ask = (purpose: Purpose) => pay(row, { purpose, cost: SYNC_COST }, now);
  return {
    takeRoom: (purpose: Purpose): boolean => {
      const decision = ask(purpose);
      row = decision.row;
      return decision.payment !== undefined;
    },
    /** How long until there may be room for a sync, if nothing else is sent. Takes nothing. */
    waitFor: (purpose: Purpose): number => {
      const decision = ask(purpose);
      return decision.payment ? 0 : decision.expectedAt - now;
    },
  };
}

/** Which syncs this tick starts (R-032 rules 7 and 8). */
export function planTick({ waiting, takeRoom, ...input }: TickInput): TickPlan {
  const { intervalMinutes, now } = input;
  const wayOf = (app: App): "shared" | "postponed" | "scheduled" | "due" => {
    if (queueFor(app.consecutiveFailures) === "app-sync") {
      if (takeRoom("webhook")) return "shared";
      if (!isSlotReached({ ...app, intervalMinutes, now })) return "postponed";
    }
    return takeRoom("scheduled") ? "scheduled" : "due";
  };
  const ways = input.apps
    .filter(({ nextSyncAt }) => isDue({ nextSyncAt, intervalMinutes, now }))
    .toSorted((a, b) => startOf(a, now) - startOf(b, now))
    .map((app) => ({ app, way: wayOf(app) }));
  const appsOf = (wanted: ReturnType<typeof wayOf>) =>
    ways.filter(({ way }) => way === wanted).map(({ app }) => app);

  const failed = appsOf("shared").map(({ id }) => ({ appId: id, priority: "webhook" as const }));
  // An app that is in both has paid already. Its job gets the higher priority.
  const isPaid = ({ appId }: WaitingItem) => failed.some((other) => other.appId === appId);
  const started = waiting.filter((item) => isPaid(item) || takeRoom(item.priority));
  // The sync of its item serves the app too, but only a scheduled one makes the full pass. The first sync of an app
  // reads everything in any case. If this tick does not start the item, the app keeps its scheduled sync, so none
  // waits for a sync that does not come.
  const isServed = ({ id, lastSyncedAt, lastFullSyncAt }: App) =>
    (!lastSyncedAt || !isFullPassDue(lastFullSyncAt, now)) &&
    started.some(({ appId }) => appId === id);
  return {
    scheduled: appsOf("scheduled")
      .filter((app) => !isServed(app))
      .map(({ id }) => id),
    shared: [...failed, ...started].toSorted((a, b) => (a.appId < b.appId ? -1 : 1)),
    postponed: appsOf("postponed"),
    withoutRoom: waiting.filter((item) => !started.includes(item)),
  };
}

/**
 * An app that was never tried goes first. So does one whose last attempt is in the future, because the clock
 * was set back: it would go last until the clock is there again.
 */
function startOf({ lastAttemptAt }: App, now: Date): number {
  return lastAttemptAt && lastAttemptAt <= now ? lastAttemptAt.getTime() : 0;
}

/** Schedules `installation-reconcile` for every sync interval (ADR-0004), if it is not scheduled so yet. */
export type ScheduleReconcile = (intervalMinutes: number) => Promise<void>;

/**
 * Queues the apps that are due (ADR-0004), all in one transaction. After it, `/healthz` hears that the tick
 * has done its work, also while the instance is unconfigured. The events and the check of the freshness are
 * stored on their own.
 */
export function tick(context: WorkerContext, scheduleReconcile?: ScheduleReconcile): JobHandler {
  const { database, jobs, ticks, log } = context;
  const storeSamples = createSampler(database);
  const forgetTokens = createTokenForgetter(context);
  return JOBS.scheduleTick.handledBy(async (_payload, { write, signal }) => {
    const { dataGeneration: generation } = await readInstanceState(database);
    await forgetTokens(generation, signal);
    const result = await write(database, { lock: "key share", generation }, (transaction) =>
      runTick(transaction, jobs),
    );
    ticks.finished();
    if (result.outcome === "refused") return;
    const { now, limits, intervalMinutes } = result.value;
    try {
      await scheduleReconcile?.(intervalMinutes);
    } catch (error) {
      // The next tick tries again.
      log.error("the reconcile keeps its old interval", {}, error);
    }
    await storeSamples(limits, generation);
    await recordFreshnessCheck({ database, generation, now });
    // Also with too many permissions. Last, so that a failure stops nothing else.
    await createSyncRuns(runStore).endFinished(database, generation);
  });
}

type Limits = ReadonlyMap<StoredLimit["resource"], LimitRow>;

async function runTick(
  transaction: LockedTransaction,
  jobs: Pick<Jobs, "send">,
): Promise<Schedule & { readonly limits: Limits }> {
  const schedule = await readSchedule(transaction);
  // The budget counts by the clock of this process.
  const processNow = Date.now();
  const limits = await readLimits(transaction, processNow);
  const end = { ...schedule, limits };
  if (await hasTooManyPermissions(transaction)) return end;

  const visible = await transaction
    .select(APP)
    .from(apps)
    .where(and(eq(apps.visibility, "visible"), hasNoFirstSync));
  if (!limits.has("rest") && visible.length > 0) await startBucket(transaction, processNow);
  // The probes are REST requests.
  const room = createRoom(limits.get("rest") ?? newRow(processNow), processNow);
  const plan = planTick({
    ...schedule,
    apps: visible,
    waiting: await readWaitingItems(transaction),
    takeRoom: room.takeRoom,
  });
  await postpone(transaction, plan.postponed, schedule);
  // Only a tick starts them, so none starts before the next one. `manual` and `import` have the same room.
  const wait = Math.max(room.waitFor("import"), TICK_MS);
  const expectedAt = new Date(schedule.now.getTime() + wait);
  await deferItems(transaction, plan.withoutRoom, expectedAt);
  for (const appId of plan.scheduled) {
    await jobs.send(transaction, JOBS.appSyncScheduled, { appId });
  }
  for (const { appId, priority } of plan.shared) {
    await jobs.send(transaction, JOBS.appSync, { appId }, { priority });
  }
  return end;
}

async function readSchedule(transaction: LockedTransaction): Promise<Schedule> {
  const [settings] = await transaction
    .select({
      intervalMinutes: instanceState.syncIntervalMinutes,
      now: sql`floor(extract(epoch from clock_timestamp()) * 1000)::double precision`.mapWith(
        (time) => new Date(Number(time)),
      ),
    })
    .from(instanceState);
  if (!settings) throw new InstanceStateMissingError();
  return settings;
}

type StoredLimit = typeof rateLimitState.$inferSelect;

const toRow = ({ resetAt, blockedUntil, refilledAt, ...row }: StoredLimit): LimitRow => ({
  ...row,
  // Without a time, the hour counts as over.
  resetAt: resetAt?.getTime() ?? 0,
  blockedUntil: blockedUntil?.getTime() ?? 0,
  refilledAt: refilledAt.getTime(),
});

/** The stored tokens are those of the last request, so the ones released since are added. */
async function readLimits(transaction: LockedTransaction, now: number): Promise<Limits> {
  const rows = await transaction.select().from(rateLimitState);
  return new Map(rows.map((row) => [row.resource, refreshed(toRow(row), now)]));
}

/**
 * Scheduled tokens are released from the time of the row on. So without a row there are none, and this tick
 * queues no scheduled sync. Without this one, only another request to GitHub would ever make the row. Apps
 * come from an import, whose requests go through the budget, so after "Delete all data" the budget has stored
 * what it remembers before an app is there. If it stores its row right now, that one counts.
 */
async function startBucket(transaction: LockedTransaction, now: number): Promise<void> {
  const { resetAt, refilledAt, ...row } = newRow(now);
  await transaction
    .insert(rateLimitState)
    .values({
      ...row,
      resource: "rest",
      resetAt: new Date(resetAt),
      blockedUntil: null,
      refilledAt: new Date(refilledAt),
    })
    .onConflictDoNothing();
}

/** Then no token is given out (R-003). The apps stay due, so the first tick after it queues them. */
async function hasTooManyPermissions(transaction: LockedTransaction): Promise<boolean> {
  const [connection] = await transaction
    .select({ status: githubConnection.status })
    .from(githubConnection);
  return connection?.status === "excess_permissions";
}

/**
 * The result of a sync or a new interval can change these rows at the same time. So they are locked and read
 * again, in the order of plan.md §4.2, and what has changed is left alone. The interval is read after the
 * wait for the lock. If it is a new one, its change has set the due times or is about to do it.
 */
async function postpone(
  transaction: LockedTransaction,
  postponed: TickPlan["postponed"],
  { intervalMinutes }: Schedule,
): Promise<void> {
  if (postponed.length === 0) return;
  const planned = new Map(postponed.map((app) => [app.id, app.nextSyncAt.getTime()]));
  const rows = await transaction
    .select(APP)
    .from(apps)
    .where(inArray(apps.id, [...planned.keys()]))
    .orderBy(asc(apps.id))
    .for("no key update");
  const current = await readSchedule(transaction);
  if (current.intervalMinutes !== intervalMinutes) return;
  const [startedAt, endedAt] = [current.now, current.now];
  for (const { id, syncSlot, nextSyncAt } of rows) {
    if (nextSyncAt.getTime() !== planned.get(id)) continue;
    const slot = nextSlot({ syncSlot, intervalMinutes, startedAt, endedAt });
    await transaction.update(apps).set({ nextSyncAt: slot }).where(eq(apps.id, id));
  }
}

/** Stores the numbers of each limit that are not the ones it has stored last (R-042). */
function createSampler(database: Database): (limits: Limits, generation: number) => Promise<void> {
  const stored = new Map<StoredLimit["resource"], string>();
  return async (limits, generation) => {
    for (const [resource, { limit, used }] of limits) {
      const fields = { resource, remaining: Math.max(0, limit - used), limit };
      const event: UsageEvent = { name: "rate_limit_sampled", fields };
      const numbers = [generation, fields.remaining, limit].join();
      if (stored.get(resource) === numbers) continue;
      if (await recordUsageEvent(database, { generation, event })) stored.set(resource, numbers);
    }
  };
}
