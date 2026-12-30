import "server-only";
import { sql, type SQL } from "drizzle-orm";
import { z } from "zod";
import type { Database } from "@/platform/db";
import { activityItems, apps, githubUsers, inboxDismissals } from "@/platform/db/schema";
import type { InboxFilters, InboxQuery, StoredInbox, StoredInboxItem } from "../application/list";
import { isWaitingItem, waitingSinceTime } from "../application/ports/waiting";

/*
 * The database expects far fewer waiting items than there can be. With `exists` it made a join of each condition
 * and read all apps again for every item: 0.4 seconds for 40,000 items. So the hidden apps are read once, and a
 * dismissal is looked up by its key.
 */
const isAppHidden = sql`${activityItems.appId} in (
  select ${apps.id} from ${apps} where ${apps.visibility} = 'hidden')`;

/** Architecture §6: an item is dismissed until it has new activity. */
const isDismissed = sql`coalesce((
  select ${activityItems.lastActivityAt} <= ${inboxDismissals.activityMarker}
  from ${inboxDismissals} where ${inboxDismissals.itemId} = ${activityItems.id}), false)`;

/** Without an author there is no badge, also if one was stored before the account was gone. */
const isFirstTimer = sql`(${activityItems.isFirstTime} is true and ${activityItems.authorId} is not null)`;

/** The database refuses to compare another text with an ID. */
const isOfApp = (id: string): SQL =>
  z.guid().safeParse(id).success ? sql`${activityItems.appId} = ${id}::uuid` : sql`false`;

/** `isInInbox()` for a query, with the filters. */
function matches({ app, type, first, dismissed }: InboxFilters): SQL {
  const conditions = [
    isWaitingItem,
    sql`not ${isAppHidden}`,
    app === undefined ? undefined : isOfApp(app),
    type && sql`${activityItems.kind} = ${type}`,
    first ? isFirstTimer : undefined,
    dismissed ? undefined : sql`not ${isDismissed}`,
  ];
  return sql.join(
    conditions.filter((condition) => condition !== undefined),
    sql` and `,
  );
}

type Row = Omit<StoredInboxItem, "waitingSince"> & { readonly waitingSince: string };

/**
 * One statement, so that the count, the page and the time are from the same moment. The page is cut before the
 * names are joined to it, along the index `activity_items_waiting`.
 */
export async function readInbox(
  db: Pick<Database, "select">,
  { limit, cursor, ...filters }: InboxQuery,
): Promise<StoredInbox> {
  const isMatch = matches(filters);
  const isAfter = cursor
    ? sql`(${waitingSinceTime}, ${activityItems.id}) > (${cursor.since.toISOString()}::timestamptz, ${cursor.id}::uuid)`
    : sql`true`;
  // The statement stands in `from`, because Drizzle drops the names of the tables in a field.
  const inbox = sql`(
    select
      now() as time,
      (select count(*)::integer from ${activityItems} where ${isMatch}) as total,
      (
        select coalesce(json_agg(json_build_object(
          'id', page.id, 'kind', page.kind, 'number', page.number, 'title', page.title, 'url', page.url,
          'app', json_build_object('id', ${apps.id}, 'owner', ${apps.ownerLogin}, 'name', ${apps.name}),
          'author', case when ${githubUsers.githubUserId} is not null then json_build_object(
            'login', ${githubUsers.login}, 'avatarUrl', ${githubUsers.avatarUrl}) end,
          'isFirstTimeContributor', page.is_first_timer,
          'waitingSince', page.since,
          'isDismissed', page.is_dismissed) order by page.since, page.id), '[]')
        from (
          select ${activityItems}.*, ${waitingSinceTime} as since,
            ${isFirstTimer} as is_first_timer, ${isDismissed} as is_dismissed
          from ${activityItems}
          where ${isMatch} and ${isAfter}
          order by ${waitingSinceTime}, ${activityItems.id}
          limit ${limit + 1}
        ) as page
        join ${apps} on ${apps.id} = page.app_id
        left join ${githubUsers} on ${githubUsers.githubUserId} = page.author_id
      ) as items
  ) as inbox`;
  const [row] = await db
    .select({
      serverTime: sql`inbox.time`.mapWith(apps.lastSyncedAt),
      total: sql<number>`inbox.total`,
      items: sql<readonly Row[]>`inbox.items`,
    })
    .from(inbox);
  if (!row) throw new Error("The inbox query has no row.");
  return {
    serverTime: row.serverTime,
    total: row.total,
    items: row.items.map((item) => ({ ...item, waitingSince: new Date(item.waitingSince) })),
  };
}
