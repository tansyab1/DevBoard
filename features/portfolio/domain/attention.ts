import type { AppStatus } from "./status";

/** An open issue or pull request. The caller leaves out closed and merged ones. */
export interface AttentionItem {
  readonly kind: "issue" | "pull_request";
  /** Unique among the items of one app and kind. */
  readonly number: number;
  readonly url: string;
  readonly isDraft: boolean;
  /** The author is neither the owner nor a bot. A deleted account counts as community. */
  readonly isCommunity: boolean;
  readonly openedAt: Date;
  /** When a pull request last left draft. */
  readonly readyAt: Date | null;
  readonly firstOwnerResponseAt: Date | null;
}

export interface AttentionFacts {
  /** The one that is shown: `.devboard.yml` goes before the derived status (A-SP8). */
  readonly status: AppStatus;
  readonly items: readonly AttentionItem[];
  /** The sync error state of architecture §6. One failed sync is not enough. */
  readonly hasSyncError: boolean;
  /** Of the newest release that is not a draft (`latestPublishedAt`), or `null` if there is none. */
  readonly latestPublishedAt: Date | null;
  /** `null` until GitHub has given it. */
  readonly lastCommitAt: Date | null;
}

/** The same names, in the same order, as in the API contract. */
export type AttentionRule =
  | "pr_waiting_over_7_days"
  | "pr_waiting"
  | "issue_waiting_over_48_hours"
  | "issue_waiting"
  | "sync_error"
  | "release_overdue";

export interface AttentionLine {
  readonly rule: AttentionRule;
  readonly points: number;
  readonly itemKind: AttentionItem["kind"] | null;
  readonly itemNumber: number | null;
  readonly waitingSince: Date | null;
  readonly url: string | null;
}

export interface Attention {
  /** The sum of the points of `lines`. */
  readonly score: number;
  readonly isArchived: boolean;
  readonly lines: readonly AttentionLine[];
  /** The reason for the flag "Needs attention". The app is flagged unless this is `null`. */
  readonly flaggedLine: AttentionLine | null;
  readonly oldestWaitingSince: Date | null;
}

/** What the default order of the overview depends on. */
export interface AttentionRank {
  readonly score: number;
  readonly oldestWaitingSince: Date | null;
  readonly lastCommitAt: Date | null;
  readonly name: string;
  readonly id: string;
}

const HOUR_MS = 60 * 60 * 1_000;
const PR_LIMIT_MS = 7 * 24 * HOUR_MS;
const ISSUE_LIMIT_MS = 48 * HOUR_MS;
const RELEASE_LIMIT_MS = 180 * 24 * HOUR_MS;

/** FR-8. A record in the order of the breakdown. */
const POINTS: Readonly<Record<AttentionRule, number>> = {
  pr_waiting_over_7_days: 5,
  pr_waiting: 1,
  issue_waiting_over_48_hours: 3,
  issue_waiting: 1,
  sync_error: 4,
  release_overdue: 2,
};
const RULES = Object.keys(POINTS);

/** The score of FR-8 with its breakdown, and the flag of FR-9. */
export function deriveAttention(facts: AttentionFacts, now: Date): Attention {
  const isArchived = facts.status === "archived";
  // Longest wait first, so that the first line that fits is always the longest wait.
  const waiting = facts.items
    .filter(isWaiting)
    .map((item) => itemLine(item, now))
    .toSorted(compareWaits);
  const lines = isArchived ? [] : [...waiting, ...appLines(facts, now)].toSorted(compareRules);

  return {
    score: lines.reduce((sum, line) => sum + line.points, 0),
    isArchived,
    lines,
    flaggedLine: isArchived ? null : (waiting.find(isOverLimit) ?? null),
    // Also for an archived app: its items are in the inbox, which FR-8 names for the tie-break.
    oldestWaitingSince: waiting[0]?.waitingSince ?? null,
  };
}

/**
 * The default order of the overview. Without a waiting item, or with an unknown last commit, an app comes
 * after those that have one. The ID makes the order total, because FR-8 ends at the name.
 */
export function compareByAttention(a: AttentionRank, b: AttentionRank): number {
  return (
    b.score - a.score ||
    compare(
      a.oldestWaitingSince?.getTime() ?? Infinity,
      b.oldestWaitingSince?.getTime() ?? Infinity,
    ) ||
    compare(b.lastCommitAt?.getTime() ?? -Infinity, a.lastCommitAt?.getTime() ?? -Infinity) ||
    compareCodePoints(a.name.toLowerCase(), b.name.toLowerCase()) ||
    compare(a.id, b.id)
  );
}

/** Architecture §6, "Waiting item". */
function isWaiting(item: AttentionItem): boolean {
  return item.isCommunity && !item.isDraft && item.firstOwnerResponseAt === null;
}

function itemLine({ kind, number, url, ...item }: AttentionItem, now: Date) {
  const waitingSince = item.readyAt ?? item.openedAt;
  const waitedMs = now.getTime() - waitingSince.getTime();
  const rule = kind === "pull_request" ? prRule(waitedMs) : issueRule(waitedMs);
  return { rule, points: POINTS[rule], itemKind: kind, itemNumber: number, waitingSince, url };
}

const prRule = (waitedMs: number): AttentionRule =>
  waitedMs > PR_LIMIT_MS ? "pr_waiting_over_7_days" : "pr_waiting";

const issueRule = (waitedMs: number): AttentionRule =>
  waitedMs > ISSUE_LIMIT_MS ? "issue_waiting_over_48_hours" : "issue_waiting";

const isOverLimit = ({ rule }: AttentionLine): boolean =>
  rule === "pr_waiting_over_7_days" || rule === "issue_waiting_over_48_hours";

function appLines(facts: AttentionFacts, now: Date): AttentionLine[] {
  const rules: AttentionRule[] = [];
  if (facts.hasSyncError) rules.push("sync_error");
  if (isReleaseOverdue(facts, now)) rules.push("release_overdue");
  return rules.map((rule) => ({
    rule,
    points: POINTS[rule],
    itemKind: null,
    itemNumber: null,
    waitingSince: null,
    url: null,
  }));
}

/** Points need proof: without a release or a known last commit there are none. */
function isReleaseOverdue(facts: AttentionFacts, now: Date): boolean {
  const { status, latestPublishedAt, lastCommitAt } = facts;
  if (status !== "released" && status !== "maintained") return false;
  if (latestPublishedAt === null || lastCommitAt === null) return false;
  const age = now.getTime() - latestPublishedAt.getTime();
  return age > RELEASE_LIMIT_MS && lastCommitAt > latestPublishedAt;
}

type ItemLine = ReturnType<typeof itemLine>;

/** The kind and the number decide between equal waits, so that the order of the input never does. */
function compareWaits(a: ItemLine, b: ItemLine): number {
  return (
    a.waitingSince.getTime() - b.waitingSince.getTime() ||
    compare(b.itemKind, a.itemKind) ||
    a.itemNumber - b.itemNumber
  );
}

/** Sorting is stable, so lines of the same rule stay in the order of their waits. */
const compareRules = (a: AttentionLine, b: AttentionLine): number =>
  RULES.indexOf(a.rule) - RULES.indexOf(b.rule);

function compare<T extends number | string>(a: T, b: T): number {
  if (a === b) return 0;
  return a < b ? -1 : 1;
}

/**
 * Not `localeCompare()`, whose order depends on the version of ICU and so would differ between the
 * server, the browser and the database. With `toLowerCase()` it is the order that PostgreSQL 18 gives for
 * `lower(name COLLATE "pg_unicode_fast")`.
 */
function compareCodePoints(a: string, b: string): number {
  const others = Array.from(b);
  for (const [index, character] of Array.from(a).entries()) {
    const other = others[index] ?? "";
    // Only characters above U+FFFF have two UTF-16 units, so the longer one is the higher one.
    if (character !== other)
      return compare(character.length, other.length) || compare(character, other);
  }
  return compare(a.length, b.length);
}
