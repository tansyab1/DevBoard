/*
 * GitHub's history of stars (ADR-0005, "Star history"): weeks, newest first, with a count for each day from
 * Sunday on. A day is one of GitHub's calendar, which need not be UTC.
 */

/** As GitHub gives a week. `week` is the Unix time of its start. */
export interface WeekAnswer {
  readonly week: number;
  readonly total: number;
  readonly days: readonly number[];
}
export interface StarDay {
  /** `YYYY-MM-DD`, so that texts compare like dates. */
  readonly day: string;
  readonly newStars: number;
}
/** Its seven days, from Sunday on. */
export type Week = readonly StarDay[];

const SECOND = 1_000;
const DAY = 86_400 * SECOND;
const DAYS_OF_WEEK = 7;
const SUNDAY = 0;
/** With 30 weeks each, more than GitHub has existed. */
export const MOST_PAGES = 100;

const isCount = (value: number): boolean => Number.isInteger(value) && value >= 0;

/** The days of a week, or `null` if the answer cannot be right. */
export function weekOf({ week, total, days }: WeekAnswer): Week | null {
  if (days.length !== DAYS_OF_WEEK || !days.every(isCount)) return null;
  if (days.reduce((sum, stars) => sum + stars, 0) !== total) return null;
  // GitHub does not promise that a week starts at midnight UTC.
  const start = Math.round((week * SECOND) / DAY) * DAY;
  // Also refuses a time that is no date.
  if (new Date(start).getUTCDay() !== SUNDAY) return null;
  return days.map((newStars, index) => ({
    day: new Date(start + index * DAY).toISOString().slice(0, 10),
    newStars,
  }));
}

/** In the order of the calendar. A week that started between two requests puts another one on two pages. */
export function daysOf(weeks: readonly Week[]): readonly StarDay[] {
  const byDay = new Map(weeks.flat().map((day) => [day.day, day]));
  return [...byDay.values()].sort((one, other) => (one.day < other.day ? -1 : 1));
}

export const starsFrom = (days: readonly StarDay[], first: string): number =>
  days.reduce((sum, { day, newStars }) => (day >= first ? sum + newStars : sum), 0);

export const coversDay = (weeks: readonly Week[], wanted: string): boolean =>
  weeks.some(([sunday]) => sunday !== undefined && sunday.day <= wanted);

/** A history without a star is wrong if GitHub has counted one (R-025, "Never a false zero"). */
export const isFalseZero = (historyTotal: number, counts: readonly number[]): boolean =>
  historyTotal === 0 && counts.some((count) => count > 0);

/**
 * Whether page 1 says that it is the whole history, but is full and lacks stars that GitHub counts. Then its
 * link to page 2 is more likely missing than the stars, and a part must not pass for the whole.
 */
export const isCutShort = (
  page1: { readonly weeks: readonly Week[]; readonly next: number | null; readonly size: number },
  counts: readonly number[],
): boolean => {
  const stars = starsFrom(page1.weeks.flat(), "");
  return (
    page1.next === null &&
    page1.weeks.length >= page1.size &&
    counts.every((count) => count > stars)
  );
};

/**
 * The page to read after this one, or `null` after the last. `invalid`: a link that would leave weeks out or
 * lead in a circle.
 */
export function nextPageAfter(
  page: number,
  link: Readonly<Record<string, string>> | null,
): number | "invalid" | null {
  if (link === null) return null;
  const next = Number(link.page);
  return next === page + 1 && next <= MOST_PAGES ? next : "invalid";
}

export interface BackfillState {
  readonly status: "pending" | "running" | "complete" | "failed";
  readonly totalAtStart: number;
  readonly historyTotal: number | null;
  readonly comparedTotal: number | null;
}
/**
 * Whether the daily full pass asks for a job. A complete history is read again while its total differs from the
 * count of GitHub, or if nobody has compared the two. An app that began without a star is complete at once. It is
 * compared as soon as it has one, because others can have come and gone before.
 */
export function needsBackfill(state: BackfillState, starsNow: number | null): boolean {
  if (state.status !== "complete") return true;
  if (state.comparedTotal !== null) return state.historyTotal !== state.comparedTotal;
  return state.totalAtStart > 0 || (starsNow ?? 0) > 0;
}
