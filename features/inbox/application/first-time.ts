import "server-only";
import { and, eq, exists, lt, or, sql } from "drizzle-orm";
import { alias } from "drizzle-orm/pg-core";
import type { Database } from "@/platform/db";
import type { LockedTransaction } from "@/platform/db/instance-lock";
import { activityItems, githubUsers } from "@/platform/db/schema";
import type { GithubGateway } from "@/platform/github/gateway";
import { earlierItemsOf, readItemsOfAuthor } from "@/platform/github/graphql";
import { requireRepository, type RepositoryOptions } from "@/platform/github/graphql/repository";
import { authorsOfTurn, isFirstTimeContributor } from "../domain/first-time";
import { isWaitingItem } from "./ports/waiting";

/** What the job hands over. The features do not know each other's use cases (architecture §5). */
export interface FirstTimeCheck {
  readonly database: Database;
  readonly gateway: GithubGateway;
  /** Who pays, for which repository, and when to stop. */
  readonly request: RepositoryOptions & { readonly signal: AbortSignal };
  readonly appId: string;
  /** Another one for each sync, so that the authors take turns. */
  readonly turn: number;
  /** Runs the write only if the app is still as it was before the requests, and with the lock of a sync. */
  readonly store: (write: (transaction: LockedTransaction) => Promise<void>) => Promise<void>;
}

interface Candidate {
  readonly id: string;
  readonly number: number;
  readonly openedAt: Date;
  readonly author: string;
  readonly isFirstTime: boolean;
  /** An earlier issue or merged pull request of the author that is stored here. */
  readonly hasEarlier: boolean;
}

/**
 * Who of the waiting items is a first-time contributor (R-027, ADR-0005). In the job and not in the sync,
 * because it costs a request for each author.
 *
 * No request is sent for an item that needs no answer, for an author without an account, for an earlier item
 * that is stored here, or for a badge that is there: what ends it is an item that a sync brings.
 *
 * Limit: "no badge" is stored as `false`, like "not looked at yet". So an author whose earlier item is too old
 * to be stored here is looked up again by later jobs, within the limit of `authorsOfTurn()`.
 */
export async function refreshFirstTime(check: FirstTimeCheck): Promise<void> {
  const { gateway, request, appId, turn } = check;
  const candidates = await readCandidates(check);
  const isBadge = new Map<string, boolean>(
    candidates.flatMap(({ id, isFirstTime, hasEarlier }) =>
      isFirstTime && hasEarlier ? [[id, false]] : [],
    ),
  );
  const unknown = Map.groupBy(
    candidates.filter(({ isFirstTime, hasEarlier }) => !isFirstTime && !hasEarlier),
    ({ author }) => author,
  );

  let failure: { readonly error: unknown } | undefined;
  let isAsked = false;
  for (const author of authorsOfTurn([...unknown.keys()], turn)) {
    request.signal.throwIfAborted();
    try {
      const items = await readItemsOfAuthor(gateway, { ...request, author });
      isAsked = true;
      for (const item of unknown.get(author) ?? []) {
        if (isFirstTimeContributor(earlierItemsOf(items, item))) isBadge.set(item.id, true);
      }
    } catch (error) {
      // What the searches before it have found is not asked for again.
      failure = { error };
      break;
    }
  }
  request.signal.throwIfAborted();
  if (isBadge.size > 0) {
    // The list does not say whose it is, and another repository can have got the name meanwhile.
    if (isAsked) await requireRepository(gateway, request);
    await check.store((transaction) => storeBadges(transaction, appId, isBadge));
  }
  if (failure) throw failure.error;
}

/** The waiting items whose author has a login. The newest first. */
async function readCandidates({
  database,
  appId,
}: Pick<FirstTimeCheck, "database" | "appId">): Promise<readonly Candidate[]> {
  const earlier = alias(activityItems, "earlier");
  const isEarlier = or(
    lt(earlier.openedAt, activityItems.openedAt),
    and(eq(earlier.openedAt, activityItems.openedAt), lt(earlier.number, activityItems.number)),
  );
  const counts = or(eq(earlier.kind, "issue"), eq(earlier.state, "merged"));
  const ofAuthor = and(
    eq(earlier.appId, activityItems.appId),
    eq(earlier.authorId, activityItems.authorId),
  );
  return database
    .select({
      id: activityItems.id,
      number: activityItems.number,
      openedAt: activityItems.openedAt,
      author: githubUsers.login,
      isFirstTime: activityItems.isFirstTime,
      hasEarlier: sql<boolean>`${exists(
        database
          .select({ id: earlier.id })
          .from(earlier)
          .where(and(ofAuthor, isEarlier, counts)),
      )}`,
    })
    .from(activityItems)
    .innerJoin(githubUsers, eq(githubUsers.githubUserId, activityItems.authorId))
    .where(and(eq(activityItems.appId, appId), isWaitingItem))
    .orderBy(sql`${activityItems.openedAt} desc`, sql`${activityItems.number} desc`);
}

async function storeBadges(
  transaction: LockedTransaction,
  appId: string,
  isBadge: ReadonlyMap<string, boolean>,
): Promise<void> {
  await transaction.execute(sql`
      update ${activityItems} set is_first_time = found.is_first_time
      from unnest(
        ${sql.param([...isBadge.keys()])}::uuid[], ${sql.param([...isBadge.values()])}::boolean[]
      ) as found (id, is_first_time)
      where ${activityItems.id} = found.id and ${activityItems.appId} = ${appId}`);
}
