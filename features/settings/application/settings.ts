import "server-only";
import { max, sql } from "drizzle-orm";
import { changeSyncInterval } from "@/features/sync/application";
import type { Database } from "@/platform/db";
import {
  InstanceStateMissingError,
  writeWithLock,
  type WriteResult,
} from "@/platform/db/instance-lock";
import { instanceState, rateLimitState, webhookDeliveries } from "@/platform/db/schema";
import { refreshed } from "@/platform/github/budget/shares";
import type { components } from "@/platform/http/api-types.gen";

type Schemas = components["schemas"];
type Settings = Schemas["Settings"];
type RateLimit = Schemas["RateLimit"];
type RateLimits = Schemas["RateLimits"];
type Reader = Pick<Database, "select">;

/** `serverTime` is that of the database. */
interface Answer<T> {
  readonly data: T;
  readonly serverTime: Date;
}
/** Only whether there is a secret. The secret itself never comes here. */
interface Webhooks {
  readonly isConfigured: boolean;
}

const NOW = sql`clock_timestamp()`.mapWith(rateLimitState.refilledAt);

/** What S5 shows (R-045). Theme and density are in cookies. */
export async function readSettings(
  db: Reader,
  { isConfigured }: Webhooks,
): Promise<Answer<Settings>> {
  const lastDelivery = db
    .select({ at: max(webhookDeliveries.receivedAt).as("at") })
    .from(webhookDeliveries)
    .as("last_delivery");
  const [row] = await db
    .select({
      syncIntervalMinutes: instanceState.syncIntervalMinutes,
      includeForks: instanceState.includeForks,
      includeArchived: instanceState.includeArchived,
      lastDeliveryAt: lastDelivery.at,
      serverTime: NOW,
    })
    .from(instanceState)
    .crossJoin(lastDelivery);
  if (!row) throw new InstanceStateMissingError();
  const { lastDeliveryAt, serverTime, ...stored } = row;
  const data = {
    ...stored,
    // A check of the table allows no other number.
    syncIntervalMinutes: stored.syncIntervalMinutes as Settings["syncIntervalMinutes"],
    webhooks: { isConfigured, lastDeliveryAt: lastDeliveryAt?.toISOString() ?? null },
  };
  return { data, serverTime };
}

/**
 * Stores the interval and the new due times of all apps, or neither. The next tick changes the schedule of
 * `installation-reconcile`. `refused`: all data was deleted since `generation`, and the default stays.
 */
export function changeInterval(
  db: Database,
  {
    generation,
    minutes,
    ...webhooks
  }: Webhooks & { readonly generation: number; readonly minutes: Settings["syncIntervalMinutes"] },
): Promise<WriteResult<Answer<Settings>>> {
  return writeWithLock(db, { lock: "no key update", generation }, async (transaction) => {
    await transaction.update(instanceState).set({ syncIntervalMinutes: minutes });
    await changeSyncInterval(transaction, { minutes });
    return readSettings(transaction, webhooks);
  });
}

/** Shares of GitHub's limit at which the meter changes (design-system.md, "BudgetMeter"). */
const NEAR_CAP = 0.4;
const CAP = 0.5;

/** The use of GitHub's limits in this hour (R-037, R-045), by the numbers of the last request. */
export async function readRateLimits(db: Reader): Promise<Answer<RateLimits>> {
  const rows = await db
    .select({ state: rateLimitState, serverTime: NOW })
    .from(instanceState)
    .leftJoin(rateLimitState, sql`true`)
    .orderBy(sql`array_position(array['rest', 'graphql'], ${rateLimitState.resource})`);
  const [first] = rows;
  if (!first) throw new InstanceStateMissingError();
  const { serverTime } = first;
  const now = serverTime.getTime();

  const readings = rows.flatMap(({ state }) => {
    if (!state) return [];
    const { resource, resetAt, blockedUntil, refilledAt, ...amounts } = state;
    const row = refreshed(
      {
        ...amounts,
        // Without a time, the hour counts as over.
        resetAt: resetAt?.getTime() ?? 0,
        blockedUntil: blockedUntil?.getTime() ?? 0,
        refilledAt: refilledAt.getTime(),
      },
      now,
    );
    const { limit, used } = row;
    const share = limit > 0 ? used / limit : 1;
    const reading: RateLimit = {
      ...{ resource, limit, used, share },
      resetAt: new Date(row.resetAt).toISOString(),
    };
    return [{ reading, resetAt: row.resetAt, blockedUntil: row.blockedUntil }];
  });
  const limits = readings.map(({ reading }) => reading);
  const tighter = limits.toSorted((a, b) => b.share - a.share)[0] ?? null;
  const state = stateOf(tighter);
  // Then there is room again below every cap, and no pause that GitHub asked for is left.
  const ends = readings.flatMap(({ reading, resetAt, blockedUntil }) =>
    reading.share >= CAP ? [resetAt, blockedUntil] : [blockedUntil],
  );
  const resumesAt = state === "paused" ? new Date(Math.max(...ends)).toISOString() : null;
  return { data: { state, tighter, limits, resumesAt }, serverTime };
}

function stateOf(tighter: RateLimit | null): RateLimits["state"] {
  if (!tighter) return "unavailable";
  if (tighter.share >= CAP) return "paused";
  return tighter.share >= NEAR_CAP ? "near_cap" : "normal";
}
