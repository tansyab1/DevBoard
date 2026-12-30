import type { Outcome, Purpose, RequestInfo } from "../gateway";
import type { LimitNumbers } from "../schemas";

const HOUR = 3_600_000;
const MINUTE = 60_000;

/** Shares of GitHub's hourly limit (ADR-0005). */
const CAP = 0.5;
const WEBHOOK_CAP = 0.47;
const STAR_CAP = 0.44;
/** Each bucket is filled steadily with its share of an hour, and holds at most 2 minutes' worth. */
const SHARES = { scheduledTokens: 0.36, starTokens: 0.05 } as const;
const BUCKET_MS = 2 * MINUTE;
/** The smallest limit of an installation. GitHub's first answer tells the real one. */
const FIRST_LIMIT = 5_000;
/** The largest number that the columns hold. */
const LARGEST = 2 ** 31 - 1;
/** Far below one request. Sums of fractions are not exact. */
const ROUNDING = 1e-6;
const NOT_MODIFIED = 304;

type Bucket = keyof typeof SHARES;

/** One row of `rate_limit_state`. Dates in milliseconds. */
export interface LimitRow {
  readonly limit: number;
  readonly used: number;
  readonly resetAt: number;
  /** 0: GitHub has asked for no pause. */
  readonly blockedUntil: number;
  readonly scheduledTokens: number;
  readonly starTokens: number;
  readonly refilledAt: number;
}

/** What a request took, so that it can be given back. */
export interface Payment {
  readonly cost: number;
  readonly bucket: Bucket | undefined;
  readonly tokens: number;
  /** The end of the hour that it was counted in. */
  readonly resetAt: number;
}

/** One way to pay. */
interface Way {
  readonly cap: number;
  readonly bucket?: Bucket;
  /** Whether it leaves free what the scheduled sync may still use before the reset. */
  readonly leavesReserve: boolean;
}

const shared = (cap: number): Way => ({ cap, leavesReserve: true });
const SCHEDULED: Way = { cap: CAP, bucket: "scheduledTokens", leavesReserve: false };

/** The first way with room pays. */
const WAYS: Readonly<Record<Purpose, readonly Way[]>> = {
  scheduled: [SCHEDULED],
  webhook: [shared(WEBHOOK_CAP)],
  enrich: [shared(WEBHOOK_CAP)],
  manual: [shared(CAP)],
  import: [shared(CAP)],
  // The token must be gone within one tick (R-039). It is one request.
  revoke: [{ cap: CAP, leavesReserve: false }],
  star_history: [{ cap: STAR_CAP, bucket: "starTokens", leavesReserve: true }],
  // Other work must not hold up a revoked access, nor the end of an outage.
  reconcile: [shared(CAP), SCHEDULED],
  probe: [shared(CAP), SCHEDULED],
};

export const newRow = (now: number): LimitRow => ({
  limit: FIRST_LIMIT,
  used: 0,
  resetAt: now + HOUR,
  blockedUntil: 0,
  scheduledTokens: 0,
  starTokens: 0,
  refilledAt: now,
});

/**
 * When the pause of a row ends. A row is never changed before its last change, so if it is, the clock was
 * set back. Then no more is left than was left at that change.
 */
export const pauseEnd = (
  { blockedUntil, refilledAt }: Pick<LimitRow, "blockedUntil" | "refilledAt">,
  now: number,
): number => blockedUntil - Math.max(0, refilledAt - now);

const capacityOf = (limit: number, bucket: Bucket): number =>
  (limit * SHARES[bucket] * BUCKET_MS) / HOUR;

/** The row at this moment: tokens are released, and an hour that has ended starts again. */
export function refreshed(row: LimitRow, now: number): LimitRow {
  // The clock can be set back.
  const elapsed = Math.max(0, now - row.refilledAt);
  const fill = (bucket: Bucket): number =>
    Math.min(
      capacityOf(row.limit, bucket),
      row[bucket] + (row.limit * SHARES[bucket] * elapsed) / HOUR,
    );
  const hasEnded = row.resetAt <= now;
  return {
    ...row,
    used: hasEnded ? 0 : row.used,
    // Until GitHub says more, the new hour is a whole one. No hour is longer.
    resetAt: hasEnded ? now + HOUR : Math.min(row.resetAt, now + HOUR),
    scheduledTokens: fill("scheduledTokens"),
    starTokens: fill("starTokens"),
    blockedUntil: Math.max(0, pauseEnd(row, now)),
    refilledAt: now,
  };
}

/** A cost above what the bucket can hold takes all of it. It could never be paid otherwise. */
const tokensFor = ({ limit }: LimitRow, bucket: Bucket, cost: number): number =>
  Math.min(cost, capacityOf(limit, bucket));

/** How long until this way has room, if nothing else is sent. 0: it has room now. */
function waitFor(row: LimitRow, way: Way, cost: number, now: number): number {
  const untilReset = row.resetAt - now;
  const room = row.limit * way.cap - row.used - cost;
  if (room < 0) return untilReset;
  let wait = 0;
  if (way.bucket) {
    const missing = tokensFor(row, way.bucket, cost) - row[way.bucket];
    if (missing > ROUNDING) wait = (missing * HOUR) / (row.limit * SHARES[way.bucket]);
  }
  if (way.leavesReserve) {
    const perMs = (row.limit * SHARES.scheduledTokens) / HOUR;
    const reserve = row.scheduledTokens + perMs * untilReset;
    // The reserve shrinks once its bucket is full, down to what the bucket holds.
    const capacity = capacityOf(row.limit, "scheduledTokens");
    const shrinks = room < capacity ? untilReset : untilReset - (room - capacity) / perMs;
    if (reserve > room + ROUNDING) wait = Math.max(wait, shrinks);
  }
  return Math.ceil(wait);
}

export type Decision =
  | { readonly row: LimitRow; readonly payment: Payment }
  | { readonly row: LimitRow; readonly payment?: undefined; readonly expectedAt: number };

/** Pays for a request, or says when there may be room. Expects a refreshed row. */
export function pay(
  row: LimitRow,
  { purpose, cost }: Pick<RequestInfo, "purpose" | "cost">,
  now: number,
): Decision {
  const { resetAt } = row;
  // Such as `GET /rate_limit`
  if (cost === 0) return { row, payment: { cost, bucket: undefined, tokens: 0, resetAt } };
  const waits = WAYS[purpose].map((way) => ({ way, wait: waitFor(row, way, cost, now) }));
  const open = waits.find(({ wait }) => wait === 0);
  if (!open) return { row, expectedAt: now + Math.min(...waits.map(({ wait }) => wait)) };

  const { bucket } = open.way;
  const paid = { ...row, used: row.used + cost };
  if (!bucket) return { row: paid, payment: { cost, bucket, tokens: 0, resetAt } };
  const tokens = Math.min(row[bucket], tokensFor(row, bucket, cost));
  return {
    row: { ...paid, [bucket]: row[bucket] - tokens },
    payment: { cost, bucket, tokens, resetAt },
  };
}

/** What did not leave costs nothing, and neither does a `304`. */
const isFree = (outcome: Outcome): boolean => !outcome.isSent || outcome.status === NOT_MODIFIED;

function giveBack(row: LimitRow, { cost, bucket, tokens, resetAt }: Payment): LimitRow {
  // The end of an hour only ever moves forward when a new one starts. The new count does not know of it.
  const isSameHour = row.resetAt <= resetAt;
  const used = isSameHour ? Math.max(0, row.used - cost) : row.used;
  if (!bucket) return { ...row, used };
  const held = Math.min(capacityOf(row.limit, bucket), row[bucket] + tokens);
  return { ...row, used, [bucket]: held };
}

/**
 * Keeps the larger count, because the numbers of GitHub vary by region.
 *
 * GitHub's number does not yet have the requests that are on their way. If others have used the limit too,
 * these come on top, so near the cap it can be passed by as many as run at once.
 */
function withNumbers(row: LimitRow, numbers: LimitNumbers, now: number): LimitRow {
  // A late answer about an hour that is over says nothing about this one.
  if (numbers.resetAt <= now) return row;
  return {
    ...row,
    limit: Math.min(numbers.limit, LARGEST),
    used: Math.min(Math.max(row.used, numbers.used), LARGEST),
    // Never later: with a slow clock the next hour of GitHub begins before ours has ended.
    resetAt: Math.min(row.resetAt, numbers.resetAt),
  };
}

/** The row after a request has ended. Expects a refreshed row. */
export function settled(row: LimitRow, payment: Payment, outcome: Outcome, now: number): LimitRow {
  const paid = isFree(outcome) ? giveBack(row, payment) : row;
  return outcome.isSent && outcome.numbers ? withNumbers(paid, outcome.numbers, now) : paid;
}

export const blocked = (row: LimitRow, until: number): LimitRow => ({
  ...row,
  blockedUntil: Math.max(row.blockedUntil, until),
});
