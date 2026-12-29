import "server-only";
import { and, eq, ne, sql, type SQL } from "drizzle-orm";
import type { Database } from "@/platform/db";
import {
  activityItems,
  apps,
  githubUsers,
  instanceState,
  ownerProfile,
  packages,
  releases,
  repoDocuments,
  syncPauses,
  syncRunItems,
  syncRuns,
} from "@/platform/db/schema";
import type { Overview, PartialOutage, StoredApp } from "../application/list";

/** What a value becomes on its way through JSON, which has no type for a time. */
type Json<T> = T extends Date
  ? string
  : T extends readonly (infer Item)[]
    ? readonly Json<Item>[]
    : T extends object
      ? { readonly [K in keyof T]: Json<T[K]> }
      : T;
const json = <T>(query: SQL) => sql<Json<T>>`(${query})`;

/** Architecture §6: from here on a partial outage leads to the sync error state. */
const LONG_OUTAGE = sql`interval '30 minutes'`;
/** The newest one that lasted so long. A shorter one after it changes nothing (R-032 rule 6). */
export const longPartialOutage = json<PartialOutage | null>(sql`
  select json_build_object(
    'kind', ${syncPauses.kind},
    'startedAt', ${syncPauses.startedAt},
    'endedAt', ${syncPauses.endedAt})
  from ${syncPauses}
  where ${syncPauses.kind} = 'outage_partial'
    and coalesce(${syncPauses.endedAt}, now()) >= ${syncPauses.startedAt} + ${LONG_OUTAGE}
  order by ${syncPauses.startedAt} desc
  limit 1`);

const latestRelease = json<StoredApp["latestRelease"]>(sql`
  select json_build_object(
    'tag', ${releases.tag}, 'publishedAt', ${releases.publishedAt}, 'url', ${releases.url})
  from ${releases}
  where ${releases.appId} = ${apps.id}
  order by ${releases.publishedAt} desc, ${releases.githubReleaseId} desc
  limit 1`);

/** The condition of the index `activity_items_waiting`. A deleted account counts as community. */
const unansweredItems = json<
  readonly Omit<StoredApp["unansweredItems"][number], "firstOwnerResponseAt">[]
>(sql`
  select coalesce(json_agg(json_build_object(
    'kind', ${activityItems.kind},
    'number', ${activityItems.number},
    'url', ${activityItems.url},
    'isDraft', ${activityItems.isDraft},
    'isCommunity', not coalesce(
      ${githubUsers.isBot} or ${githubUsers.githubUserId} =
        (select ${ownerProfile.githubUserId} from ${ownerProfile}), false),
    'openedAt', ${activityItems.openedAt},
    'readyAt', ${activityItems.readyAt})), '[]')
  from ${activityItems}
  left join ${githubUsers} on ${githubUsers.githubUserId} = ${activityItems.authorId}
  where ${activityItems.appId} = ${apps.id} and ${activityItems.state} = 'open'
    and not ${activityItems.isDraft} and ${activityItems.firstOwnerResponseAt} is null`);

/** Also after a failed lookup, but not a name that was never published (R-022). */
const linkedPackages = json<StoredApp["packages"]>(sql`
  select coalesce(json_agg(
    json_build_object('registry', ${packages.registry}, 'name', ${packages.name})
    order by ${packages.registry}, ${packages.name}), '[]')
  from ${packages}
  where ${packages.appId} = ${apps.id} and ${packages.lookupStatus} in ('found', 'failed')`);

const workflowStage = sql<string | null>`(
  select ${repoDocuments.parsed} ->> 'current_stage'
  from ${repoDocuments}
  where ${repoDocuments.appId} = ${apps.id} and ${repoDocuments.path} = 'workflow/state.json')`;

/**
 * An item that a stopped run left behind does not count.
 *
 * The query inside runs once for all apps, and `offset 0` makes it go from the few running runs to their
 * items. The database keeps no statistics of texts, so without that it would read the items of 14 days.
 */
export const isSyncing = sql<boolean>`${apps.id} in (
  select item.app_id
  from ${syncRuns}
  cross join lateral (
    select ${syncRunItems.appId} from ${syncRunItems}
    where ${syncRunItems.runId} = ${syncRuns.id} and ${syncRunItems.status} = 'running'
    offset 0) as item
  where ${syncRuns.status} = 'running')`;

const APP = {
  id: apps.id,
  ownerLogin: apps.ownerLogin,
  name: apps.name,
  description: apps.description,
  topics: apps.topics,
  isPrivate: apps.isPrivate,
  isArchived: apps.isArchived,
  homepageUrl: apps.homepageUrl,
  openIssues: apps.openIssues,
  commits: apps.commits,
  lastCommitAt: apps.lastCommitAt,
  visibility: apps.visibility,
  lastSyncedAt: apps.lastSyncedAt,
  consecutiveFailures: apps.consecutiveFailures,
  lastErrorCode: apps.lastErrorCode,
};

/**
 * Everything that the overview shows, in one statement. So the number of queries never depends on the apps,
 * and all values are from the same moment, also while a sync is stored or everything is deleted.
 */
export async function readOverview(
  db: Pick<Database, "select">,
  visibility: StoredApp["visibility"],
): Promise<Overview> {
  const rows = await db
    .select({
      serverTime: sql`now()`.mapWith(apps.lastSyncedAt),
      longPartialOutage,
      app: APP,
      latestRelease,
      unansweredItems,
      packages: linkedPackages,
      workflowStage,
      isSyncing,
    })
    .from(instanceState)
    // The one row of `instance_state` is there also without an app. Nothing shows without an owner.
    .leftJoin(apps, and(eq(apps.visibility, visibility), ne(instanceState.status, "unconfigured")));
  const [first] = rows;
  if (!first) throw new Error("The table instance_state has no row.");
  const { serverTime, longPartialOutage: outage } = first;
  return {
    serverTime,
    longPartialOutage: outage && {
      ...outage,
      startedAt: new Date(outage.startedAt),
      endedAt: timeOf(outage.endedAt),
    },
    apps: rows.flatMap(({ app, latestRelease: release, unansweredItems: items, ...row }) =>
      app
        ? {
            ...app,
            latestRelease: release && { ...release, publishedAt: new Date(release.publishedAt) },
            unansweredItems: items.map((item) => ({
              ...item,
              openedAt: new Date(item.openedAt),
              readyAt: timeOf(item.readyAt),
              firstOwnerResponseAt: null,
            })),
            packages: row.packages,
            workflowStage: row.workflowStage,
            isSyncing: row.isSyncing,
          }
        : [],
    ),
  };
}

const timeOf = (text: string | null): Date | null => (text === null ? null : new Date(text));
