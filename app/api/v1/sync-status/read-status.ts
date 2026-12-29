import "server-only";
import { and, eq, inArray, ne, sql } from "drizzle-orm";
import { freshnessState } from "@/features/portfolio/application/list";
import { isSyncing, longPartialOutage } from "@/features/portfolio/infrastructure/overview";
import type { createSyncRuns } from "@/features/sync/application/runs";
import { ACTIVE } from "@/features/sync/application/waiting-items";
import { syncErrorState, type Pause } from "@/features/sync/domain/error-state";
import type { Database } from "@/platform/db";
import { InstanceStateMissingError } from "@/platform/db/instance-lock";
import { apps, instanceState, rateLimitState, syncRunItems, syncRuns } from "@/platform/db/schema";
import { pauseEnd } from "@/platform/github/budget/shares";
import type { components } from "@/platform/http/api-types.gen";

type Schemas = components["schemas"];
type SyncStatus = Schemas["SyncStatus"];
type AppStatus = SyncStatus["apps"][number];
type Reader = Pick<Database, "select">;

/** What an app waits for in a run of the owner, or `null` if it waits in none. */
interface Waiting {
  readonly reason: AppStatus["deferredReason"];
  readonly expectedAt: string | null;
}

/**
 * The item that waits longest: of equal keys the last one counts. Only those of the owner's runs, because an
 * app that waits for its next slot is not deferred. While GitHub has asked for a pause, no item starts, so
 * also one without a reason is there. For the form of the query, see `isSyncing`.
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
  where ${inArray(syncRuns.status, ACTIVE)} and ${inArray(syncRuns.trigger, ["manual", "import"])}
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
      ...{ isSyncing, waiting },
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
      app ? [{ ...app, isSyncing: row.isSyncing, waiting: row.waiting }] : [],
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

/** Never synced is oldest. Of several such apps, one in the error state tells the owner more. */
const isOlder = ({ freshness: a }: AppStatus, { freshness: b }: AppStatus): boolean => {
  if (a.lastSyncedAt !== b.lastSyncedAt) {
    if (a.lastSyncedAt === null || b.lastSyncedAt === null) return a.lastSyncedAt === null;
    return Date.parse(a.lastSyncedAt) < Date.parse(b.lastSyncedAt);
  }
  return a.state === "error" && b.state !== "error";
};

/** The contract has no state for an instance without a visible app. Nothing was synced there. */
const NO_APP: Schemas["Freshness"] = { state: "never", lastSyncedAt: null, errorCode: null };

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
  const all = stored.apps.map((app) => statusOf(app, stored));
  const oldest = all.reduce<AppStatus | undefined>(
    (found, app) => (!found || isOlder(app, found) ? app : found),
    undefined,
  );
  const rest = all
    .filter(({ appId }) => appId > cursor.toLowerCase())
    .toSorted((a, b) => (a.appId < b.appId ? -1 : 1));
  const page = rest.slice(0, limit);
  const status: SyncStatus = {
    global: oldest?.freshness ?? NO_APP,
    appsInError: all.filter(({ freshness }) => freshness.state === "error").length,
    // Without an owner, a run that is left tells nothing either.
    activeRun: all.length > 0 ? activeRun : null,
    apps: page,
  };
  const nextCursor = rest.length > limit ? (page.at(-1)?.appId ?? null) : null;
  return { status, meta: { serverTime: stored.serverTime, nextCursor, total: all.length } };
}
