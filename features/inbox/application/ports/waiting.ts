import "server-only";
import { sql } from "drizzle-orm";
import type { LockedTransaction } from "@/platform/db/instance-lock";
import { activityItems, githubUsers, ownerProfile } from "@/platform/db/schema";

/** What GitHub said about one item. The rules of R-027 are in `domain/waiting.ts`. */
export interface ItemObservation {
  readonly kind: "issue" | "pull_request";
  readonly number: number;
  /** When a pull request last left draft. */
  readonly readyAt: Date | null;
  readonly firstOwnerResponseAt: Date | null;
}

/**
 * `isWaiting()` for a query of `activity_items`, first the condition of the index `activity_items_waiting`.
 * It does not look at the visibility of the app. An app that was never synced has no items yet: that is
 * unknown, and not the same as "nothing waits".
 */
export const isWaitingItem = sql<boolean>`(
  ${activityItems.state} = 'open' and not ${activityItems.isDraft}
  and ${activityItems.firstOwnerResponseAt} is null
  and not exists (
    select 1 from ${githubUsers}
    where ${githubUsers.githubUserId} = ${activityItems.authorId}
      and (${githubUsers.isBot} or ${githubUsers.githubUserId} in
        (select ${ownerProfile.githubUserId} from ${ownerProfile}))
  ))`;

/** `waitingSince()` for a query, as the index has it. With the ID after it, the order is total. */
export const waitingSinceTime =
  sql`coalesce(${activityItems.readyAt}, ${activityItems.openedAt})`.mapWith(
    activityItems.openedAt,
  );

/** One column of the rows, so that any number of rows needs one statement with few parameters. */
const column = <T>(rows: readonly T[], value: (row: T) => unknown) => sql.param(rows.map(value));

/**
 * Stores since when the items of one app wait and when the owner answered, inside the caller's store
 * transaction, after the items themselves. An answer that is gone on GitHub is gone here too. Returns the
 * number of changed items. Who is a first-time contributor comes from `app-enrich`.
 */
export async function storeWaitingState(
  transaction: LockedTransaction,
  {
    appId,
    observations,
  }: { readonly appId: string; readonly observations: readonly ItemObservation[] },
): Promise<number> {
  if (observations.length === 0) return 0;
  const { rows } = await transaction.execute(sql`
    update ${activityItems} set
      ready_at = seen.ready_at, first_owner_response_at = seen.first_owner_response_at
    from unnest(
      ${column(observations, ({ kind }) => kind)}::text[],
      ${column(observations, ({ number }) => number)}::integer[],
      ${column(observations, ({ readyAt }) => readyAt)}::timestamptz[],
      ${column(observations, ({ firstOwnerResponseAt }) => firstOwnerResponseAt)}::timestamptz[]
    ) as seen (kind, number, ready_at, first_owner_response_at)
    where ${activityItems.appId} = ${appId}
      and ${activityItems.kind} = seen.kind and ${activityItems.number} = seen.number
      and (${activityItems.readyAt}, ${activityItems.firstOwnerResponseAt})
        is distinct from (seen.ready_at, seen.first_owner_response_at)
    returning ${activityItems.id}`);
  return rows.length;
}
