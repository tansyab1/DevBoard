import { eq, max } from "drizzle-orm";
import type { Database } from "@/platform/db";
import {
  readInstanceState,
  writeWithLock,
  type LockedTransaction,
  type WriteResult,
} from "@/platform/db/instance-lock";
import { rateLimitState } from "@/platform/db/schema";
import type { RateLimitResource } from "@/platform/metrics/labels";
import type { LimitRow } from "./shares";

/**
 * Works out the new row, and an answer for the caller. `blockedUntil` is the later pause of the two rows,
 * or 0, because a pause is for every request.
 */
export type Change<T> = (
  row: LimitRow,
  blockedUntil: number,
) => { readonly row: LimitRow; readonly value: T };

export interface ChangeOptions {
  readonly resource: RateLimitResource;
  /** `dataGeneration` of the state that the request started with. */
  readonly generation: number;
  /** The row to start from if none is stored. */
  readonly first: LimitRow;
}

export interface LimitStore {
  readonly generation: () => Promise<number>;
  /**
   * Changes of a row run one after the other, also those of two processes. `refused`: all data was deleted,
   * and nothing was stored.
   */
  readonly change: <T>(options: ChangeOptions, change: Change<T>) => Promise<WriteResult<T>>;
}

const toDate = (time: number): Date | null => (time === 0 ? null : new Date(time));
const toTime = (date: Date | null | undefined): number => date?.getTime() ?? 0;

const toColumns = (row: LimitRow) => ({
  ...row,
  resetAt: new Date(row.resetAt),
  blockedUntil: toDate(row.blockedUntil),
  refilledAt: new Date(row.refilledAt),
});

/** Only this row, so that a request for the other limit cannot deadlock with this one. */
async function lockRow(
  transaction: LockedTransaction,
  resource: RateLimitResource,
): Promise<LimitRow | undefined> {
  const [stored] = await transaction
    .select()
    .from(rateLimitState)
    .where(eq(rateLimitState.resource, resource))
    .for("update");
  if (!stored) return undefined;
  const { limit, used, scheduledTokens, starTokens, refilledAt } = stored;
  return {
    limit,
    used,
    // Without a time, the hour counts as over.
    resetAt: toTime(stored.resetAt),
    blockedUntil: toTime(stored.blockedUntil),
    scheduledTokens,
    starTokens,
    refilledAt: refilledAt.getTime(),
  };
}

/** Two requests can both find no row. The second one waits here for the first, and then uses its row. */
async function insertRow(
  transaction: LockedTransaction,
  resource: RateLimitResource,
  first: LimitRow,
): Promise<LimitRow> {
  await transaction
    .insert(rateLimitState)
    .values({ resource, ...toColumns(first) })
    .onConflictDoNothing();
  return (await lockRow(transaction, resource)) as LimitRow;
}

/** `rate_limit_state` (plan.md §4.2). */
export const createStore = (database: Database): LimitStore => ({
  generation: async () => (await readInstanceState(database)).dataGeneration,
  change: ({ resource, generation, first }, change) =>
    writeWithLock(database, { lock: "key share", generation }, async (transaction) => {
      const stored =
        (await lockRow(transaction, resource)) ?? (await insertRow(transaction, resource, first));
      const [pause] = await transaction
        .select({ until: max(rateLimitState.blockedUntil) })
        .from(rateLimitState);
      const { row, value } = change(stored, toTime(pause?.until));
      await transaction
        .update(rateLimitState)
        .set(toColumns(row))
        .where(eq(rateLimitState.resource, resource));
      return value;
    }),
});
