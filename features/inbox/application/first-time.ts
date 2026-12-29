import "server-only";
import { and, eq, exists, lt, or, sql, type SQL } from "drizzle-orm";
import { alias } from "drizzle-orm/pg-core";
import type { Database } from "@/platform/db";
import type { LockedTransaction } from "@/platform/db/instance-lock";
import { activityItems, githubUsers } from "@/platform/db/schema";
import { GatewayError, type GatewayErrorCode, type GithubGateway } from "@/platform/github/gateway";
import { earlierItemsOf, readItemsOfAuthor } from "@/platform/github/graphql";
import { requireRepository, type RepositoryOptions } from "@/platform/github/graphql/repository";
import { AUTHORS_PER_JOB, isFirstTimeContributor } from "../domain/first-time";
import { isWaitingItem } from "./ports/waiting";

/**
 * A failed search that can be the fault of its author, if GitHub still answers for the repository. Every other
 * error, such as an empty budget, would meet the next author as well.
 */
const CAN_CONCERN_ONE_AUTHOR: ReadonlySet<GatewayErrorCode> = new Set([
  "network",
  "timeout",
  "server_error",
  "refused",
  "invalid_response",
  "invalid_request",
]);

/** What the job hands over. The features do not know each other's use cases (architecture §5). */
export interface FirstTimeCheck {
  readonly database: Database;
  readonly gateway: GithubGateway;
  /** Who pays, for which repository, and when to stop. */
  readonly request: RepositoryOptions & { readonly signal: AbortSignal };
  readonly appId: string;
  /** Runs the write only if the app is still as it was before the requests, and with the lock of a sync. */
  readonly store: (write: (transaction: LockedTransaction) => Promise<void>) => Promise<void>;
}

interface Candidate {
  readonly id: string;
  readonly number: number;
  readonly openedAt: Date;
  /** The login. `null` if the account is gone, or was never known. */
  readonly author: string | null;
  readonly isFirstTime: true | null;
  /** An earlier issue or merged pull request of the author is stored here. */
  readonly hasEarlier: boolean;
  /** An earlier item of the author was looked at, and the author was no first-time contributor then. */
  readonly isKnown: boolean;
}

/**
 * Who of the waiting items is a first-time contributor (R-027, ADR-0005). In the job and not in the sync,
 * because it costs a request for each author.
 *
 * Each author is looked up once: the answer is stored, and `null` means that nobody has looked. The author of the
 * oldest item comes first, so no new item delays anybody. No request is sent for an item that needs no answer, for
 * an author without an account, or if what is stored here gives the answer.
 *
 * Limits: an author whose search failed for himself gets no badge and is not asked for again. A repository that
 * loses its name to another one between the question for it and the last search is not noticed.
 */
export async function refreshFirstTime(check: FirstTimeCheck): Promise<void> {
  const { gateway, request, appId } = check;
  const candidates = await readCandidates(check);
  const answers = new Map(candidates.flatMap(answerFromHere));
  const unknown = Map.groupBy(
    candidates.filter(({ id, isFirstTime }) => isFirstTime === null && !answers.has(id)),
    ({ author }) => author,
  );
  const authors = [...unknown.keys()].filter((author) => author !== null).slice(0, AUTHORS_PER_JOB);

  let failure: { readonly error: unknown } | undefined;
  try {
    // Before the searches, whose lists do not say whose they are: another repository can have got the name.
    if (authors.length > 0) await requireRepository(gateway, request);
    for (const author of authors) {
      const items = await searchFor(check, author);
      for (const item of unknown.get(author) ?? []) {
        answers.set(item.id, isFirstTimeContributor(earlierItemsOf(items, item)));
      }
    }
  } catch (error) {
    request.signal.throwIfAborted();
    // What is known by now is not asked for again.
    failure = { error };
  }
  if (answers.size > 0) {
    await check.store((transaction) => storeAnswers(transaction, appId, answers));
  }
  if (failure) throw failure.error;
}

/** "No badge", if what is stored here says so. A badge ends with an earlier item, or with the account. */
function answerFromHere(item: Candidate): (readonly [string, boolean])[] {
  const { id, author, isFirstTime, hasEarlier, isKnown } = item;
  const isOver = hasEarlier || (isFirstTime ? author === null : isKnown);
  return isOver ? [[id, false]] : [];
}

/** `null` if the items of this author cannot be known. Fails if the next author would fare no better. */
async function searchFor({ gateway, request }: FirstTimeCheck, author: string) {
  request.signal.throwIfAborted();
  try {
    return await readItemsOfAuthor(gateway, { ...request, author });
  } catch (error) {
    request.signal.throwIfAborted();
    if (!(error instanceof GatewayError && CAN_CONCERN_ONE_AUTHOR.has(error.code))) throw error;
    const isAnswering = await requireRepository(gateway, request).then(
      () => true,
      () => false,
    );
    if (!isAnswering) throw error;
    return null;
  }
}

/** The waiting items with a badge, and those that nobody has looked at. The oldest first. */
async function readCandidates({
  database,
  appId,
}: Pick<FirstTimeCheck, "database" | "appId">): Promise<readonly Candidate[]> {
  const earlier = alias(activityItems, "earlier");
  const isStored = (condition: SQL | undefined) =>
    sql<boolean>`${exists(
      database
        .select({ id: earlier.id })
        .from(earlier)
        .where(and(ofAuthor, isEarlier, condition)),
    )}`;
  const isEarlier = or(
    lt(earlier.openedAt, activityItems.openedAt),
    and(eq(earlier.openedAt, activityItems.openedAt), lt(earlier.number, activityItems.number)),
  );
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
      isFirstTime: sql<true | null>`${activityItems.isFirstTime}`,
      hasEarlier: isStored(or(eq(earlier.kind, "issue"), eq(earlier.state, "merged"))),
      isKnown: isStored(eq(earlier.isFirstTime, false)),
    })
    .from(activityItems)
    .leftJoin(githubUsers, eq(githubUsers.githubUserId, activityItems.authorId))
    .where(
      and(
        eq(activityItems.appId, appId),
        isWaitingItem,
        sql`${activityItems.isFirstTime} is not false`,
      ),
    )
    .orderBy(activityItems.openedAt, activityItems.number);
}

async function storeAnswers(
  transaction: LockedTransaction,
  appId: string,
  answers: ReadonlyMap<string, boolean>,
): Promise<void> {
  await transaction.execute(sql`
      update ${activityItems} set is_first_time = found.is_first_time
      from unnest(
        ${sql.param([...answers.keys()])}::uuid[], ${sql.param([...answers.values()])}::boolean[]
      ) as found (id, is_first_time)
      where ${activityItems.id} = found.id and ${activityItems.appId} = ${appId}`);
}
