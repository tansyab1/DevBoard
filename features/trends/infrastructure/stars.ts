import "server-only";
import { and, eq, inArray, sql } from "drizzle-orm";
import { z } from "zod";
import type { Database } from "@/platform/db";
import type { LockedTransaction } from "@/platform/db/instance-lock";
import { apps, metricSnapshots, starBackfills, starHistoryDays } from "@/platform/db/schema";
import { GatewayError } from "@/platform/github/gateway";
import { requireRepository } from "@/platform/github/graphql/repository";
import type { JobErrorCode } from "@/platform/jobs";
import {
  readEnrichTarget,
  requestOf,
  storeOfApp,
  type EnrichContext,
  type EnrichTarget,
} from "../application/contributors";
import {
  coversDay,
  daysOf,
  isCutShort,
  isFalseZero,
  needsBackfill,
  nextPageAfter,
  starsFrom,
  weekOf,
  type StarDay,
  type Week,
} from "../domain/stars";

/**
 * GitHub's star history, and where DevBoard keeps it (ADR-0005, "Star history"). Nothing here can read who
 * has starred: the list of these people is never asked for.
 *
 * Sources, read on 2026-12-29 for the API version 2026-03-10:
 * - https://docs.github.com/en/rest/activity/starring#get-repository-star-history
 * - https://docs.github.com/en/rest/activity/starring#get-stargazer-count
 */

const PAGE_SIZE = 30;
/** How often the two counts are read, if a star came or went between them. */
const MOST_COUNTS = 3;

const count = z.int32().nonnegative();
const historySchema = z.array(z.object({ week: z.int(), total: count, days: z.array(count) }));
const countSchema = z.object({ count }).transform((body) => body.count);

/** An app whose star history is not read yet, or has to be compared again. */
export type StarWork = EnrichTarget & {
  readonly isComplete: boolean;
  readonly nextPage: number;
  /** From this day on, the snapshots have the stars. */
  readonly firstSnapshot: string;
};

const ofApp = ({ repository: { appId } }: EnrichTarget) => eq(starBackfills.appId, appId);

/** `null` if there is nothing to do: the app is gone or hidden, or its history is complete. */
export async function readStarWork(database: Database, appId: string): Promise<StarWork | null> {
  const target = await readEnrichTarget(database, appId);
  if (!target) return null;
  const [row] = await database
    .select({
      state: starBackfills,
      stars: apps.stars,
      // Every backfill starts together with a snapshot. The day of today is only for a row without one.
      firstSnapshot: sql<string>`coalesce(
        (select min(${metricSnapshots.day}) from ${metricSnapshots}
          where ${metricSnapshots.appId} = ${starBackfills.appId}),
        (now() at time zone 'utc')::date)::text`,
    })
    .from(starBackfills)
    .innerJoin(apps, eq(apps.id, starBackfills.appId))
    .where(eq(starBackfills.appId, appId));
  if (!row || !needsBackfill(row.state, row.stars)) return null;
  const { status, nextPage } = row.state;
  return {
    ...target,
    isComplete: status === "complete",
    nextPage,
    firstSnapshot: row.firstSnapshot,
  };
}

// --- Requests ------------------------------------------------------------------------------------

const requestFor = (work: EnrichTarget, context: EnrichContext) => {
  const { repository, mayRetry, signal } = requestOf(work, context);
  return { repository, mayRetry, signal, purpose: "star_history" } as const;
};

interface HistoryPage {
  readonly weeks: readonly Week[];
  readonly next: number | null;
}

async function readPage(
  context: EnrichContext,
  work: EnrichTarget,
  page: number,
): Promise<HistoryPage> {
  const { data, nextPage } = await context.gateway.rest({
    ...requestFor(work, context),
    route: "GET /repos/{owner}/{repo}/stargazers/history",
    parameters: { per_page: PAGE_SIZE, page },
    schema: historySchema,
  });
  const weeks = data.map(weekOf);
  const next = nextPageAfter(page, nextPage);
  if (!weeks.every((week) => week !== null) || next === "invalid") {
    throw new GatewayError("invalid_response");
  }
  return { weeks, next };
}

async function readCount(context: EnrichContext, work: EnrichTarget): Promise<number> {
  const { data } = await context.gateway.rest({
    ...requestFor(work, context),
    route: "GET /repos/{owner}/{repo}/stargazers/count",
    schema: countSchema,
  });
  return data;
}

/** No answer about stars says whose they are, and another repository can have got the name meanwhile. */
const requireSame = (context: EnrichContext, work: EnrichTarget): Promise<void> =>
  requireRepository(context.gateway, {
    ...requestFor(work, context),
    repositoryId: work.repositoryId,
  });

// --- Storage -------------------------------------------------------------------------------------

/** The rows for these days: only those with stars, and none that a snapshot has. */
async function insertDays(
  transaction: LockedTransaction,
  { repository: { appId }, firstSnapshot }: StarWork,
  days: readonly StarDay[],
): Promise<void> {
  const rows = days
    .filter(({ day, newStars }) => newStars > 0 && day < firstSnapshot)
    .map((day) => ({ appId, ...day }));
  if (rows.length > 0) await transaction.insert(starHistoryDays).values(rows);
}

const deleteAll = (transaction: LockedTransaction, { repository: { appId } }: EnrichTarget) =>
  transaction.delete(starHistoryDays).where(eq(starHistoryDays.appId, appId));

/** `false` if the app or its backfill has changed since `work` was read. Then nothing is stored. */
async function store(
  context: EnrichContext,
  work: StarWork,
  write: (transaction: LockedTransaction) => Promise<void>,
): Promise<boolean> {
  let isStored = false;
  await storeOfApp(context, work, async (transaction) => {
    const [row] = await transaction
      .select()
      .from(starBackfills)
      .where(ofApp(work))
      .for("no key update");
    // Another job for this app was faster.
    if (row?.nextPage !== work.nextPage) return;
    if ((row.status === "complete") !== work.isComplete) return;
    await write(transaction);
    isStored = true;
  });
  return isStored;
}

/**
 * Reads the next page and stores it with the place to go on from. The last page has none, so a job that is
 * stopped before the total check reads that page again.
 */
export async function backfillPage(
  context: EnrichContext,
  work: StarWork,
): Promise<{ readonly isStored: boolean; readonly isLast: boolean }> {
  const { appId } = work.repository;
  const { weeks, next } = await readPage(context, work, work.nextPage);
  await requireSame(context, work);
  const days = daysOf(weeks);
  // A week can be read twice, and have lost a star between the two.
  const isOfPage = inArray(
    starHistoryDays.day,
    days.map(({ day }) => day),
  );
  const isStored = await store(context, work, async (transaction) => {
    await transaction
      .delete(starHistoryDays)
      .where(and(eq(starHistoryDays.appId, appId), isOfPage));
    await insertDays(transaction, work, days);
    await transaction
      .update(starBackfills)
      .set({ status: "running", nextPage: next ?? work.nextPage, errorCode: null })
      .where(ofApp(work));
  });
  return { isStored, isLast: next === null };
}

/** Page 1 of the history between two counts of GitHub, which agree unless a star came or went. */
async function readBetweenCounts(context: EnrichContext, work: StarWork) {
  for (let times = 1; ; times += 1) {
    const before = await readCount(context, work);
    const page = await readPage(context, work, 1);
    const after = await readCount(context, work);
    if (before === after || times === MOST_COUNTS)
      return { page, counts: [before, after] as const };
  }
}

/** This page of the history and all after it. */
async function readFrom(
  context: EnrichContext,
  work: StarWork,
  first: number,
): Promise<readonly Week[]> {
  const weeks: Week[] = [];
  for (let next: number | null = first; next !== null;) {
    const page: HistoryPage = await readPage(context, work, next);
    weeks.push(...page.weeks);
    ({ next } = page);
  }
  return weeks;
}

/**
 * Compares the history with the count of GitHub, both read at the same moment, and completes the backfill
 * (ADR-0005, "Total check"). A repeated check reads the whole history and stores it anew, so that the days are
 * those that the total is about. `false` as in `store()`.
 *
 * New stars are on page 1, so only that one is read between the counts. The others can take minutes. They come
 * after it: a week that begins meanwhile then puts another week on two pages, and none on no page.
 */
export async function completeBackfill(context: EnrichContext, work: StarWork): Promise<boolean> {
  const { page, counts } = await readBetweenCounts(context, work);
  if (isCutShort({ ...page, size: PAGE_SIZE }, counts)) throw new GatewayError("invalid_response");
  const isOnPage1 = page.next === null || coversDay(page.weeks, work.firstSnapshot);
  const isWhole = work.isComplete || !isOnPage1;
  const older = isWhole && page.next !== null ? await readFrom(context, work, page.next) : [];
  await requireSame(context, work);

  const days = daysOf([...older, ...page.weeks]);
  const [before, comparedTotal] = counts;
  // In the transaction, because a purge meanwhile would look like a history without stars.
  return store(context, work, async (transaction) => {
    const historyTotal = isWhole
      ? starsFrom(days, "")
      : (await storedStars(transaction, work)) + starsFrom(days, work.firstSnapshot);
    if (isFalseZero(historyTotal, counts)) throw new GatewayError("invalid_response");
    const isCompared = before === comparedTotal;
    // The last check that could be made still says more than none.
    if (!isCompared && work.isComplete) return;
    if (isWhole) {
      await deleteAll(transaction, work);
      await insertDays(transaction, work, days);
    }
    const totals = { historyTotal, comparedTotal, comparedAt: sql`now()` };
    await transaction
      .update(starBackfills)
      .set({ status: "complete", errorCode: null, ...(isCompared && totals) })
      .where(ofApp(work));
  });
}

async function storedStars(transaction: LockedTransaction, work: EnrichTarget): Promise<number> {
  const [row] = await transaction
    .select({ stars: sql`coalesce(sum(${starHistoryDays.newStars}), 0)`.mapWith(Number) })
    .from(starHistoryDays)
    .where(eq(starHistoryDays.appId, work.repository.appId));
  return row?.stars ?? 0;
}

/**
 * The daily full pass tries again (R-025). A wrong answer makes the pages before it doubtful, so none is kept.
 * If GitHub only did not answer, they stay. A complete history stays in both cases, with its totals: it was
 * right when it was compared, and only a better one takes its place.
 */
export async function failBackfill(
  context: EnrichContext,
  work: StarWork,
  { errorCode, isWrong }: { readonly errorCode: JobErrorCode; readonly isWrong: boolean },
): Promise<void> {
  if (work.isComplete) return;
  await store(context, work, async (transaction) => {
    if (isWrong) await deleteAll(transaction, work);
    const start = { nextPage: 1, historyTotal: null, comparedTotal: null, comparedAt: null };
    await transaction
      .update(starBackfills)
      .set({ status: "failed", errorCode, ...(isWrong && start) })
      .where(ofApp(work));
  });
}
