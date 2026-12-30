import { describe, expect, test } from "vitest";
import {
  coversDay,
  daysOf,
  isCutShort,
  isFalseZero,
  needsBackfill,
  MOST_PAGES,
  nextPageAfter,
  starsFrom,
  weekOf,
  type Week,
} from "./stars";

const DAY = 86_400;
const HOUR = 3_600;
/** 2026-12-06, a Sunday. */
const SUNDAY = Date.parse("2026-12-06") / 1_000;
const QUIET = [0, 0, 0, 0, 0, 0, 0];
const answer = (week: number, days: readonly number[], total?: number) => ({
  week,
  days,
  total: total ?? days.reduce((sum, stars) => sum + stars, 0),
});
const weekAt = (week: number, days: readonly number[]): Week => {
  const found = weekOf(answer(week, days));
  if (!found) throw new Error("The week is not valid");
  return found;
};

describe("a week of GitHub", () => {
  test.each([
    ["at midnight UTC", 0],
    ["after it, as in California", 8 * HOUR],
    ["before it, as in Japan", -9 * HOUR],
    ["a second less than half a day after it", 12 * HOUR - 1],
    ["a second less than half a day before it", 1 - 12 * HOUR],
  ])("starts on its Sunday, %s", (_name, offset) => {
    expect(weekAt(SUNDAY + offset, [1, 0, 0, 2, 0, 0, 3])).toEqual([
      { day: "2026-12-06", newStars: 1 },
      { day: "2026-12-07", newStars: 0 },
      { day: "2026-12-08", newStars: 0 },
      { day: "2026-12-09", newStars: 2 },
      { day: "2026-12-10", newStars: 0 },
      { day: "2026-12-11", newStars: 0 },
      { day: "2026-12-12", newStars: 3 },
    ]);
  });

  test.each([
    ["days that do not add up", answer(SUNDAY, [1, 0, 0, 0, 0, 0, 0], 2)],
    ["six days", answer(SUNDAY, [1, 0, 0, 0, 0, 0])],
    ["eight days", answer(SUNDAY, [...QUIET, 1])],
    ["less than no star", answer(SUNDAY, [-1, 2, 0, 0, 0, 0, 0])],
    ["half a star", answer(SUNDAY, [0.5, 0.5, 0, 0, 0, 0, 0])],
    ["a start that is no Sunday", answer(SUNDAY + 3 * DAY, QUIET)],
    ["a start that is no date", answer(Number.MAX_SAFE_INTEGER, QUIET)],
  ])("is refused with %s", (_name, week) => {
    expect(weekOf(week)).toBeNull();
  });
});

test("a week that is on two pages counts once, as it was read last", () => {
  const weeks = [
    weekAt(SUNDAY, [1, 0, 0, 0, 0, 0, 0]),
    weekAt(SUNDAY - 7 * DAY, [0, 0, 0, 0, 0, 0, 5]),
    weekAt(SUNDAY, [1, 1, 0, 0, 0, 0, 0]),
  ];
  const days = daysOf(weeks);
  expect(days).toHaveLength(14);
  expect(days.filter(({ newStars }) => newStars > 0)).toEqual([
    { day: "2026-12-05", newStars: 5 },
    { day: "2026-12-06", newStars: 1 },
    { day: "2026-12-07", newStars: 1 },
  ]);
});

test("stars from a day on include that day", () => {
  const days = daysOf([weekAt(SUNDAY, [1, 2, 4, 0, 0, 0, 8])]);
  expect(starsFrom(days, "2026-12-07")).toBe(14);
  expect(starsFrom(days, "2026-12-13")).toBe(0);
  expect(starsFrom(days, "2020-01-01")).toBe(15);
});

test("weeks cover a day if they reach back to it", () => {
  const weeks = [weekAt(SUNDAY, QUIET), weekAt(SUNDAY - 7 * DAY, QUIET)];
  expect(coversDay(weeks, "2026-11-29")).toBe(true);
  expect(coversDay(weeks, "2026-11-28")).toBe(false);
  expect(coversDay([], "2026-11-28")).toBe(false);
});

describe("no false zero", () => {
  test.each([
    ["an empty history with stars", 0, [120, 120], true],
    ["a star that came between the two counts", 0, [0, 1], true],
    ["the last star that was taken back between them", 0, [1, 0], true],
    ["a repository that has lost all its stars", 0, [0, 0], false],
    ["another total than the count", 118, [120, 120], false],
  ])("%s", (_name, historyTotal, counts, expected) => {
    expect(isFalseZero(historyTotal, counts)).toBe(expected);
  });
});

describe("a first page that says that it is all", () => {
  const WEEK = 7 * DAY;
  /** Weeks with a star each. */
  const pageOf = (length: number, next: number | null = null) => ({
    weeks: Array.from({ length }, (_, age) => weekAt(SUNDAY - age * WEEK, [1, 0, 0, 0, 0, 0, 0])),
    ...{ next, size: 30 },
  });

  test.each([
    ["is cut short if it is full and stars are missing", pageOf(30), [31, 31], true],
    ["is whole if it has all stars", pageOf(30), [30, 30], false],
    ["is whole if it had all stars at one of the counts", pageOf(30), [30, 31], false],
    ["is whole if it has more than GitHub counts", pageOf(30), [12, 12], false],
    ["is whole if there is room for more weeks", pageOf(29), [120, 120], false],
    ["says nothing if there is a next page", pageOf(30, 2), [120, 120], false],
  ])("%s", (_name, page, counts, expected) => {
    expect(isCutShort(page, counts)).toBe(expected);
  });
});

describe("the next page", () => {
  test("is the one that GitHub links to", () => {
    expect(nextPageAfter(1, { page: "2", per_page: "30" })).toBe(2);
    expect(nextPageAfter(MOST_PAGES - 1, { page: "100" })).toBe(MOST_PAGES);
    expect(nextPageAfter(7, null)).toBeNull();
  });

  test.each([
    ["the same page", 3, { page: "3" }],
    ["an earlier one, a circle", 3, { page: "1" }],
    ["one that leaves others out", 3, { page: "5" }],
    ["no page", 3, { after: "abc" }],
    ["more pages than GitHub has", MOST_PAGES, { page: "101" }],
  ])("is refused with a link to %s", (_name, page, link) => {
    expect(nextPageAfter(page, link)).toBe("invalid");
  });
});

describe("the daily full pass asks for a job", () => {
  const complete = {
    status: "complete",
    totalAtStart: 5,
    historyTotal: 5,
    comparedTotal: 5,
  } as const;
  const unchecked = { ...complete, historyTotal: null, comparedTotal: null };
  test.each([
    ["not begun", { ...unchecked, status: "pending" }, 5, true],
    ["not ended", { ...unchecked, status: "running" }, 5, true],
    ["failed", { ...unchecked, status: "failed" }, 0, true],
    ["complete, and the totals agree", complete, 9, false],
    ["complete, and the totals differ", { ...complete, comparedTotal: 6 }, 6, true],
    ["complete, but the check was skipped", unchecked, 5, true],
    ["never a star", { ...unchecked, totalAtStart: 0 }, 0, false],
    ["never a star, and the number is not known", { ...unchecked, totalAtStart: 0 }, null, false],
    ["the first star after the import", { ...unchecked, totalAtStart: 0 }, 1, true],
    ["the first star, compared", { ...complete, totalAtStart: 0 }, 5, false],
    [
      "the first star, and the totals differ",
      { ...complete, totalAtStart: 0, historyTotal: 6 },
      5,
      true,
    ],
  ] as const)("%s", (_name, state, stars, expected) => {
    expect(needsBackfill(state, stars)).toBe(expected);
  });
});
