import "server-only";
import { and, asc, desc, eq, sql } from "drizzle-orm";
import type { Database } from "@/platform/db";
import { activityItems, appContributors, apps, githubUsers } from "@/platform/db/schema";
import type { AppCommunity, CommunityItem, TopContributor } from "../application/community";

type Db = Pick<Database, "select">;

/** R-024: of issues and of pull requests. At most as many contributors are stored. */
const MOST_ITEMS = 10;

/**
 * The issues, pull requests and contributors of an app, or `null` if the app is not visible any more. The number
 * of queries never depends on the data.
 */
export async function readCommunity(db: Db, appId: string): Promise<AppCommunity | null> {
  const [facts, issues, pullRequests, topContributors] = await Promise.all([
    readFacts(db, appId),
    readLatest(db, appId, "issue"),
    readLatest(db, appId, "pull_request"),
    readTopContributors(db, appId),
  ]);
  return facts && { ...facts, issues, pullRequests, topContributors };
}

async function readFacts(db: Db, appId: string) {
  const [found] = await db
    .select({
      isSynced: sql<boolean>`${apps.lastSyncedAt} is not null`,
      openIssues: apps.openIssues,
      contributors: apps.contributors,
      // Every open item is stored. The ID is a value here, because Drizzle leaves out the names of the tables.
      openPullRequests: sql<number>`(
        select count(*)::integer from ${activityItems}
        where ${activityItems.appId} = ${appId}::uuid
          and ${activityItems.kind} = 'pull_request' and ${activityItems.state} = 'open')`,
    })
    .from(apps)
    .where(and(eq(apps.id, appId), eq(apps.visibility, "visible")));
  return found ?? null;
}

/** Those with the latest activity, open or closed (A-SP7), along the index `activity_items_latest`. */
async function readLatest(
  db: Db,
  appId: string,
  kind: CommunityItem["kind"],
): Promise<CommunityItem[]> {
  const rows = await db
    .select({
      kind: activityItems.kind,
      number: activityItems.number,
      title: activityItems.title,
      state: activityItems.state,
      openedAt: activityItems.openedAt,
      url: activityItems.url,
      isFirstTime: activityItems.isFirstTime,
      author: { login: githubUsers.login, avatarUrl: githubUsers.avatarUrl },
    })
    .from(activityItems)
    .leftJoin(githubUsers, eq(githubUsers.githubUserId, activityItems.authorId))
    .where(and(eq(activityItems.appId, appId), eq(activityItems.kind, kind)))
    .orderBy(desc(activityItems.lastActivityAt), desc(activityItems.number))
    .limit(MOST_ITEMS);
  return rows.map(({ isFirstTime, ...item }) => ({
    ...item,
    // As in the inbox: no badge without an author, also if one was stored before the account was gone.
    isFirstTimeContributor: isFirstTime === true && item.author !== null,
  }));
}

const readTopContributors = (db: Db, appId: string): Promise<TopContributor[]> =>
  db
    .select({
      login: githubUsers.login,
      avatarUrl: githubUsers.avatarUrl,
      contributions: appContributors.commits,
    })
    .from(appContributors)
    .innerJoin(githubUsers, eq(githubUsers.githubUserId, appContributors.githubUserId))
    .where(eq(appContributors.appId, appId))
    .orderBy(asc(appContributors.rank));
