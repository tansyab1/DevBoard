import "server-only";
import { and, eq, inArray, ne, sql } from "drizzle-orm";
import { freshnessState } from "@/features/portfolio/application/list";
import { isSyncing, longPartialOutage } from "@/features/portfolio/infrastructure/overview";
import type { createSyncRuns } from "@/features/sync/application/runs";
import { ACTIVE } from "@/features/sync/application/waiting-items";
import { syncErrorState, type Pause } from "@/features/sync/domain/error-state";
import { isStale } from "@/lib/datetime/age";
import type { Database } from "@/platform/db";
import { InstanceStateMissingError } from "@/platform/db/instance-lock";
import { apps, instanceState, rateLimitState, syncRunItems, syncRuns } from "@/platform/db/schema";
import { pauseEnd } from "@/platform/github/budget/shares";
import type { components } from "@/platform/http/api-types.gen";

type Schemas = components["schemas"];
type SyncStatus = Schemas["SyncStatus"];
type AppStatus = SyncStatus["apps"][number];
type Freshness = Schemas["Freshness"];
type Reader = Pick<Database, "select">;

const OWNERS = ["manual", "import"] as const;

/** What an app waits for in a run of the owner, or `null` if it waits in none. */
interface Waiting {
  readonly reason: AppStatus["deferredReason"];
  readonly expectedAt: string | null;
}

/**
 * The item that waits longest: of equal keys the last one counts. Only those of the owner's runs, because an
 * app that waits for its next slot is not deferred. While GitHub has asked for a pause, no item starts, so
 * also one without a reason is there.
 *
 * For the form of this query and the next one, see `isSyncing`. No test covers their `offset 0`: without it
 * the answer is the same, and only slow once there are many days of runs.
 */
const waiting = sql<Waiting | null>`(
  select jsonb_object_agg(
    item.app_id,
    jsonb_build_object('reason', item.deferred_reason, 'expectedAt', item.expected_at)
    order by item.expected_at nulls first)
  from ${syncRuns}
  cross join lateral (
    select ${syncRunItems.appId}, ${syncRunItems.deferredReason}, ${syncRunItems.expectedAt}
    from ${syncRunItems}
    where ${syncRunItems.runId} = ${syncRuns.id}
      and ${inArray(syncRunItems.status, ["waiting", "deferred"])}
    offset 0) as item
  where ${inArray(syncRuns.status, ACTIVE)} and ${inArray(syncRuns.trigger, OWNERS)}
  ) -> ${apps.id}::text`;

/** When the newest run started in which an app is not done, or `null` without one. */
interface RunStarts {
  /** Of the owner's runs. */
  readonly owners: string | null;
  /** Of all runs in which the app is being synced. */
  readonly syncing: string | null;
}

const runStarts = sql<RunStarts | null>`(
  select jsonb_object_agg(
    app.app_id, jsonb_build_object('owners', app.owners, 'syncing', app.syncing))
  from (
    select item.app_id,
      max(${syncRuns.startedAt}) filter (where ${inArray(syncRuns.trigger, OWNERS)}) as owners,
      max(${syncRuns.startedAt}) filter (where item.status = 'running') as syncing
    from ${syncRuns}
    cross join lateral (
      select ${syncRunItems.appId}, ${syncRunItems.status}
      from ${syncRunItems}
      where ${syncRunItems.runId} = ${syncRuns.id}
        and ${inArray(syncRunItems.status, ["waiting", "deferred", "running"])}
      offset 0) as item
    where ${inArray(syncRuns.status, ACTIVE)}
    group by item.app_id) as app
  ) -> ${apps.id}::text`;

/** The two limits of GitHub, with the time until which each allows no request. */
const pauses = sql<{ blockedUntil: string; refilledAt: string }[]>`(
  select coalesce(json_agg(json_build_object(
    'blockedUntil', ${rateLimitState.blockedUntil},
    'refilledAt', ${rateLimitState.refilledAt})), '[]')
  from ${rateLimitState}
  where ${rateLimitState.blockedUntil} is not null)`;

/** One statement, so that all apps are from the same moment and their number changes no number of queries. */
async function readApps(db: Reader) {
  const rows = await db
    .select({
      ...{ serverTime: sql`now()`.mapWith(apps.lastSyncedAt), longPartialOutage, pauses },
      app: {
        id: apps.id,
        ownerLogin: apps.ownerLogin,
        name: apps.name,
        visibility: apps.visibility,
        lastSyncedAt: apps.lastSyncedAt,
        consecutiveFailures: apps.consecutiveFailures,
        lastErrorCode: apps.lastErrorCode,
      },
      ...{ isSyncing, waiting, runStarts },
    })
    .from(instanceState)
    // The one row of `instance_state` is there also without an app. Nothing shows without an owner.
    .leftJoin(apps, and(eq(apps.visibility, "visible"), ne(instanceState.status, "unconfigured")));
  const [first] = rows;
  if (!first) throw new InstanceStateMissingError();
  const { serverTime, longPartialOutage: outage } = first;
  const long: Pause[] = outage
    ? [
        {
          kind: outage.kind,
          startedAt: new Date(outage.startedAt),
          endedAt: outage.endedAt === null ? null : new Date(outage.endedAt),
        },
      ]
    : [];
  return {
    ...{ serverTime, long, pausedUntil: latestEnd(first.pauses, serverTime.getTime()) },
    apps: rows.flatMap(({ app, ...row }) =>
      app
        ? [{ ...app, isSyncing: row.isSyncing, waiting: row.waiting, runStarts: row.runStarts }]
        : [],
    ),
  };
}

/** The end of the pause that GitHub has asked for, or `null` if there is none now. */
function latestEnd(
  rows: readonly { blockedUntil: string; refilledAt: string }[],
  now: number,
): string | null {
  const ends = rows.map(({ blockedUntil, refilledAt }) =>
    pauseEnd({ blockedUntil: Date.parse(blockedUntil), refilledAt: Date.parse(refilledAt) }, now),
  );
  const end = Math.max(...ends);
  return end > now ? new Date(end).toISOString() : null;
}

type StoredApp = Awaited<ReturnType<typeof readApps>>["apps"][number];

function statusOf(
  app: StoredApp,
  { long, pausedUntil, serverTime }: Awaited<ReturnType<typeof readApps>>,
): AppStatus {
  const syncError = syncErrorState(app, long, serverTime);
  const isPaused = app.waiting !== null && pausedUntil !== null;
  const expectedAt = app.waiting?.expectedAt;
  return {
    ...{ appId: app.id, owner: app.ownerLogin, name: app.name },
    freshness: {
      state: freshnessState(app, syncError !== null, serverTime),
      lastSyncedAt: app.lastSyncedAt?.toISOString() ?? null,
      // Also of a single failure, which is no error state yet: the sync center tells the last result.
      errorCode: syncError?.reason ?? app.lastErrorCode,
    },
    ...(isPaused
      ? { deferredReason: "rate_limit", expectedAt: pausedUntil }
      : {
          deferredReason: app.waiting?.reason ?? null,
          expectedAt: expectedAt ? new Date(expectedAt).toISOString() : null,
        }),
  };
}

/**
 * Whether the header may say "Syncing…" for the oldest app. An assumption (open question 26): only if the
 * owner waits for the sync, or if the app has no age yet. DevBoard's own syncs take the oldest app first, so
 * otherwise the header would seldom show an age, and no warning while the worker is behind (R-036).
 *
 * After the time in which data gets stale, the run hides the age no longer: the worker may have stopped.
 */
function isGlobalSyncing({ runStarts: starts, lastSyncedAt }: StoredApp, now: Date): boolean {
  const relevant = [starts?.owners, lastSyncedAt === null ? starts?.syncing : null];
  return relevant.some((start) => start && !isStale(new Date(start), now.getTime()));
}

/** The freshness of an app as the global one. Only "syncing" differs from that of the app itself. */
const asGlobal = (app: StoredApp, { freshness }: AppStatus, now: Date): Freshness => ({
  ...freshness,
  state: freshnessState(
    { ...app, isSyncing: isGlobalSyncing(app, now) },
    freshness.state === "error",
    now,
  ),
});

/** Of several apps that were never synced, the one with the most to tell counts. */
const TELLS_MORE: readonly Freshness["state"][] = ["error", "syncing"];

/** Never synced is oldest. */
const isOlder = (a: Freshness, b: Freshness): boolean => {
  if (a.lastSyncedAt !== b.lastSyncedAt) {
    if (a.lastSyncedAt === null || b.lastSyncedAt === null) return a.lastSyncedAt === null;
    return Date.parse(a.lastSyncedAt) < Date.parse(b.lastSyncedAt);
  }
  const more = TELLS_MORE.find((state) => a.state === state || b.state === state);
  return a.state === more && b.state !== more;
};

/** The contract has no state for an instance without a visible app. Nothing was synced there. */
const NO_APP: Freshness = { state: "never", lastSyncedAt: null, errorCode: null };

/**
 * The page of apps is in the order of their IDs, so that none is missed or comes twice if another one is
 * hidden or synced meanwhile. The rest counts all visible apps, whatever the page.
 */
export async function readSyncStatus(
  db: Reader,
  { limit, cursor = "" }: { readonly limit: number; readonly cursor?: string | undefined },
  readActive: ReturnType<typeof createSyncRuns>["readActive"],
) {
  // First, so that a run that ends in between never hides behind older apps.
  const activeRun = await readActive(db);
  const stored = await readApps(db);
  const both = stored.apps.map((app) => {
    const status = statusOf(app, stored);
    return { status, global: asGlobal(app, status, stored.serverTime) };
  });
  const all = both.map(({ status }) => status);
  const oldest = both
    .map(({ global }) => global)
    .reduce<Freshness | undefined>(
      (found, one) => (!found || isOlder(one, found) ? one : found),
      undefined,
    );
  const rest = all
    .filter(({ appId }) => appId > cursor.toLowerCase())
    .toSorted((a, b) => (a.appId < b.appId ? -1 : 1));
  const page = rest.slice(0, limit);
  const status: SyncStatus = {
    global: oldest ?? NO_APP,
    appsInError: all.filter(({ freshness }) => freshness.state === "error").length,
    // Without an owner, a run that is left tells nothing either.
    activeRun: all.length > 0 ? activeRun : null,
    apps: page,
  };
  const nextCursor = rest.length > limit ? (page.at(-1)?.appId ?? null) : null;
  return { status, meta: { serverTime: stored.serverTime, nextCursor, total: all.length } };
}
