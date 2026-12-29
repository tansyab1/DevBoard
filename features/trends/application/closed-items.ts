import "server-only";
import { sql } from "drizzle-orm";
import { storeWaitingState } from "@/features/inbox/application";
import type { LockedTransaction } from "@/platform/db/instance-lock";
import { activityItems } from "@/platform/db/schema";
import { readActivity, type ActivityItem } from "@/platform/github/graphql";
import {
  requestOf,
  storeOfApp,
  storePeople,
  type EnrichContext,
  type EnrichTarget,
} from "./contributors";

/** The longer window of the response time (R-030). Maintenance keeps closed items for 100 days. */
const CLOSED_ITEM_DAYS = 90;
const DAY_MS = 86_400_000;

/**
 * The issues and pull requests that changed in the last 90 days and are closed now. A first sync reads only the
 * open ones. The open ones belong to the sync, which also knows which of them are gone.
 *
 * Limit: an item that GitHub deletes between the read and the write stays until maintenance deletes it.
 */
export async function refreshClosedItems(
  context: EnrichContext,
  target: EnrichTarget,
): Promise<void> {
  const { appId } = target.repository;
  const changedSince = new Date(target.now.getTime() - CLOSED_ITEM_DAYS * DAY_MS);
  const read = await readActivity(context.gateway, {
    ...requestOf(target, context),
    owner: target.owner,
    changedSince,
  });
  const items = read.filter(({ state }) => state !== "open");
  if (items.length === 0) return;

  await storeOfApp(context, target, async (transaction) => {
    await storePeople(
      transaction,
      items.flatMap(({ author }) => author ?? []),
    );
    const stored = await storeItems(transaction, appId, items);
    const observations = items
      .filter(({ number }) => stored.has(number))
      .map(({ kind, number, readyAt, firstOwnerResponseAt }) => ({
        ...{ kind, number, readyAt, firstOwnerResponseAt },
        earlierItemsOfAuthor: null,
      }));
    await storeWaitingState(transaction, { appId, observations });
  });
}

/** One column of the rows, so that any number of rows needs one statement with few parameters. */
const column = <T>(rows: readonly T[], value: (row: T) => unknown) => sql.param(rows.map(value));

/**
 * The numbers that are stored now as they were read. A sync can have stored a newer version since the read, and
 * that one stays. GitHub numbers issues and pull requests together.
 */
async function storeItems(
  transaction: LockedTransaction,
  appId: string,
  items: readonly ActivityItem[],
): Promise<ReadonlySet<number>> {
  const { rows } = await transaction.execute<{ number: number }>(sql`
    insert into ${activityItems} (
      app_id, kind, number, title, author_id, state, is_draft,
      opened_at, closed_at, merged_at, last_activity_at, url
    )
    select ${appId}::uuid, item.* from unnest(
      ${column(items, ({ kind }) => kind)}::text[],
      ${column(items, ({ number }) => number)}::integer[],
      ${column(items, ({ title }) => title)}::text[],
      ${column(items, ({ author }) => author?.id ?? null)}::bigint[],
      ${column(items, ({ state }) => state)}::text[],
      ${column(items, ({ isDraft }) => isDraft)}::boolean[],
      ${column(items, ({ openedAt }) => openedAt)}::timestamptz[],
      ${column(items, ({ closedAt }) => closedAt)}::timestamptz[],
      ${column(items, ({ mergedAt }) => mergedAt)}::timestamptz[],
      ${column(items, ({ updatedAt }) => updatedAt)}::timestamptz[],
      ${column(items, ({ url }) => url)}::text[]
    ) as item (kind, number)
    order by item.kind, item.number
    on conflict (app_id, kind, number) do update set
      title = excluded.title, author_id = excluded.author_id, state = excluded.state,
      is_draft = excluded.is_draft, opened_at = excluded.opened_at, closed_at = excluded.closed_at,
      merged_at = excluded.merged_at, last_activity_at = excluded.last_activity_at, url = excluded.url
    where ${activityItems.lastActivityAt} <= excluded.last_activity_at
    returning number`);
  return new Set(rows.map(({ number }) => number));
}
