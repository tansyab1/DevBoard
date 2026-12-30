import "server-only";
import { and, eq, exists, lt, or, sql, type SQL } from "drizzle-orm";
import { alias } from "drizzle-orm/pg-core";
import type { Database } from "@/platform/db";
import type { LockedTransaction } from "@/platform/db/instance-lock";
import { activityItems, githubUsers } from "@/platform/db/schema";
import {
  GatewayError,
  isOutageFailure,
  type GatewayErrorCode,
  type GithubGateway,
} from "@/platform/github/gateway";
import { earlierItemsOf, readItemsOfAuthor } from "@/platform/github/graphql";
import { requireRepository, type RepositoryOptions } from "@/platform/github/graphql/repository";
import { AUTHORS_PER_JOB, FAILURES_PER_JOB, isFirstTimeContributor } from "../domain/first-time";
import { isWaitingItem } from "./ports/waiting";

/** The answer for an author that the same question would get again. */
const FINAL_FAILURES: ReadonlySet<GatewayErrorCode> = new Set([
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
 * Each author gets one answer: it is stored, and `null` means that nobody has looked. The author of the
 * oldest item comes first, so no new item delays anybody. No request is sent for an item that needs no answer, for
 * an author without an account, or if what is stored here gives the answer.
 *
 * No badge is the answer too if the search did not find the item itself. Asked again in each job, many renamed
 * authors would take the places of the others.
 *
 * Limits: 5 authors of one app whose searches always time out would keep the others behind them waiting. A
 * repository that loses its name to another one between the question for it and the last search is not noticed.
 */
export async function refreshFirstTime(check: FirstTimeCheck): Promise<void> {
  const { gateway, request, appId } = check;
  const candidates = await readCandidates(check);
  const answers = new Map(candidates.flatMap(answerFromHere));
  const unknown = Map.groupBy(
    candidates.filter(({ id, isFirstTime }) => isFirstTime === null && !answers.has(id)),
    ({ author }) => author,
  );
  const authors = [...unknown.keys()].filter((author) => author !== null);

  let failure: { readonly error: unknown } | undefined;
  try {
    // Before the searches, whose lists do not say whose they are: another repository can have got the name.
    if (authors.length > 0) await requireRepository(gateway, request);
    let answered = 0;
    let failed = 0;
    for (const author of authors) {
      if (answered === AUTHORS_PER_JOB) break;
      const items = await searchFor(check, author, failed + 1 < FAILURES_PER_JOB);
      if (items === "later") {
        failed += 1;
        continue;
      }
      answered += 1;
      for (const item of unknown.get(author) ?? []) {
        // A list without the item is the list of somebody else, because the author was renamed, or too short.
        const isListed = items?.some(({ number }) => number === item.number) ?? false;
        answers.set(item.id, isListed && isFirstTimeContributor(earlierItemsOf(items, item)));
      }
    }
  } catch (error) {
    // What is known by now is not asked for again. After a stop, the write is refused.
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

/**
 * `null` if the items of this author cannot be known, and `later` if another job may know them. Fails if the
 * next author would fare no better: GitHub does not answer for the repository either, or the budget is empty.
 */
async function searchFor(
  { gateway, request }: FirstTimeCheck,
  author: string,
  mayFail: boolean,
): Promise<Awaited<ReturnType<typeof readItemsOfAuthor>> | "later"> {
  request.signal.throwIfAborted();
  try {
    return await readItemsOfAuthor(gateway, { ...request, author });
  } catch (error) {
    request.signal.throwIfAborted();
    const isFinal = error instanceof GatewayError && FINAL_FAILURES.has(error.code);
    if (!isFinal && !(mayFail && isOutageFailure(error))) throw error;
    const isAnswering = await requireRepository(gateway, request).then(
      () => true,
      () => false,
    );
    if (!isAnswering) throw error;
    return isFinal ? null : "later";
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
