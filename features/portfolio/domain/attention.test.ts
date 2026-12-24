import { describe, expect, expectTypeOf, it } from "vitest";
import type { components } from "@/platform/http/api-types.gen";
import {
  compareByAttention,
  deriveAttention,
  type Attention,
  type AttentionFacts,
  type AttentionItem,
  type AttentionLine,
  type AttentionRank,
} from "./attention";

type ContractLine = components["schemas"]["AttentionBreakdown"]["lines"][number];

const NOW = new Date("2026-03-01T12:00:00.000Z");
const MINUTE_MS = 60 * 1_000;
const HOUR_MS = 60 * MINUTE_MS;
const DAY_MS = 24 * HOUR_MS;

const ago = (ms: number): Date => new Date(NOW.getTime() - ms);
const days = (count: number): Date => ago(count * DAY_MS);

/** An item that waits for the owner, opened `waitingMs` ago. */
const item = (
  kind: AttentionItem["kind"],
  waitingMs: number,
  changes: Partial<AttentionItem> = {},
): AttentionItem => ({
  kind,
  number: 42,
  url: `https://github.example/items/${changes.number ?? 42}`,
  isDraft: false,
  isCommunity: true,
  openedAt: ago(waitingMs),
  readyAt: null,
  firstOwnerResponseAt: null,
  ...changes,
});
const pr = (waitingMs: number, changes?: Partial<AttentionItem>) =>
  item("pull_request", waitingMs, changes);
const issue = (waitingMs: number, changes?: Partial<AttentionItem>) =>
  item("issue", waitingMs, changes);

/** An app that nothing gives a point to. */
const facts = (changes: Partial<AttentionFacts> = {}): AttentionFacts => ({
  status: "building",
  items: [],
  hasSyncError: false,
  latestPublishedAt: null,
  lastCommitAt: null,
  ...changes,
});
const attentionOf = (changes: Partial<AttentionFacts>): Attention =>
  deriveAttention(facts(changes), NOW);
const scoreOf = (changes: Partial<AttentionFacts>): number => attentionOf(changes).score;
const isFlagged = (changes: Partial<AttentionFacts>): boolean =>
  attentionOf(changes).flaggedLine !== null;
const sumOf = ({ lines }: Attention): number => lines.reduce((sum, line) => sum + line.points, 0);

/** Every rule at once, more than once where an app can have it more than once. */
const EVERYTHING: Partial<AttentionFacts> = {
  status: "maintained",
  hasSyncError: true,
  latestPublishedAt: days(181),
  lastCommitAt: days(1),
  items: [
    issue(HOUR_MS, { number: 8 }),
    issue(3 * DAY_MS, { number: 7 }),
    pr(2 * DAY_MS, { number: 6 }),
    pr(8 * DAY_MS, { number: 5 }),
    pr(9 * DAY_MS, { number: 4 }),
  ],
};

it("has the lines of the API contract, with dates in place of texts", () => {
  type WithTexts = {
    -readonly [K in keyof AttentionLine]: K extends "waitingSince"
      ? string | null
      : AttentionLine[K];
  };
  expectTypeOf<WithTexts>().toEqualTypeOf<ContractLine>();
});

/** The table "Points" of R-013, line by line and in its order. */
describe("the points of R-013", () => {
  it.each<[string, Partial<AttentionFacts>, number]>([
    ["1 PR waiting 10 days", { items: [pr(10 * DAY_MS)] }, 5],
    ["1 PR waiting exactly 7 days", { items: [pr(7 * DAY_MS)] }, 1],
    ["1 issue waiting exactly 48 hours", { items: [issue(48 * HOUR_MS)] }, 1],
    [
      "2 issues waiting 3 days",
      { items: [issue(3 * DAY_MS, { number: 1 }), issue(3 * DAY_MS, { number: 2 })] },
      6,
    ],
    [
      "sync error state and 1 PR waiting 2 days",
      { hasSyncError: true, items: [pr(2 * DAY_MS)] },
      5,
    ],
    [
      "Maintained, release 181 days old, a commit after it",
      { status: "maintained", latestPublishedAt: days(181), lastCommitAt: days(180) },
      2,
    ],
    [
      "Maintained, release 181 days old, no commit after it",
      { status: "maintained", latestPublishedAt: days(181), lastCommitAt: days(182) },
      0,
    ],
    [
      "Archived with 3 open PRs waiting 30 days",
      { status: "archived", items: [1, 2, 3].map((number) => pr(30 * DAY_MS, { number })) },
      0,
    ],
    ["one failed sync, not yet in the sync error state", { hasSyncError: false }, 0],
  ])("%s", (_facts, changes, score) => {
    expect(scoreOf(changes)).toBe(score);
  });
});

/** The table "Thresholds" of R-015, line by line and in its order. */
describe("the flag of R-015", () => {
  it.each<[string, AttentionItem, "on" | "off"]>([
    ["a PR waiting 7 days and 1 minute", pr(7 * DAY_MS + MINUTE_MS), "on"],
    ["a PR waiting exactly 7 days", pr(7 * DAY_MS), "off"],
    ["an issue waiting 48 hours and 1 minute", issue(48 * HOUR_MS + MINUTE_MS), "on"],
    ["an issue waiting exactly 48 hours", issue(48 * HOUR_MS), "off"],
    ["a draft PR waiting 20 days", pr(20 * DAY_MS, { isDraft: true }), "off"],
    ["an issue by a bot waiting 20 days", issue(20 * DAY_MS, { isCommunity: false }), "off"],
  ])("%s", (_item, waiting, flag) => {
    expect(isFlagged({ items: [waiting] })).toBe(flag === "on");
  });

  it("a sync error alone does not flag the app", () => {
    expect(attentionOf({ hasSyncError: true })).toMatchObject({ score: 4, flaggedLine: null });
  });

  it("an overdue release alone does not flag the app", () => {
    const overdue = { latestPublishedAt: days(181), lastCommitAt: days(1) };
    expect(attentionOf({ status: "maintained", ...overdue })).toMatchObject({
      score: 2,
      flaggedLine: null,
    });
  });

  it("an archived app is never flagged", () => {
    expect(isFlagged({ ...EVERYTHING, status: "archived" })).toBe(false);
  });

  it("names the longest wait among the items over their threshold", () => {
    // The pull request has waited longer than the issue, but not yet too long.
    const items = [pr(6 * DAY_MS, { number: 1 }), issue(3 * DAY_MS, { number: 2 })];
    expect(attentionOf({ items }).flaggedLine).toMatchObject({ itemKind: "issue", itemNumber: 2 });

    const longer = [...items, pr(8 * DAY_MS, { number: 3 }), issue(9 * DAY_MS, { number: 4 })];
    expect(attentionOf({ items: longer }).flaggedLine).toEqual({
      rule: "issue_waiting_over_48_hours",
      points: 3,
      itemKind: "issue",
      itemNumber: 4,
      waitingSince: days(9),
      url: "https://github.example/items/4",
    });
  });
});

describe("boundaries", () => {
  it.each([
    ["PR, 1 ms under 7 days", pr(7 * DAY_MS - 1), 1, "pr_waiting"],
    ["PR, exactly 7 days", pr(7 * DAY_MS), 1, "pr_waiting"],
    ["PR, 1 ms over 7 days", pr(7 * DAY_MS + 1), 5, "pr_waiting_over_7_days"],
    ["issue, 1 ms under 48 hours", issue(48 * HOUR_MS - 1), 1, "issue_waiting"],
    ["issue, exactly 48 hours", issue(48 * HOUR_MS), 1, "issue_waiting"],
    ["issue, 1 ms over 48 hours", issue(48 * HOUR_MS + 1), 3, "issue_waiting_over_48_hours"],
    ["PR, opened just now", pr(0), 1, "pr_waiting"],
    ["issue, from the future, because GitHub's clock is ahead", issue(-1), 1, "issue_waiting"],
  ] as const)("%s", (_name, waiting, points, rule) => {
    const result = attentionOf({ items: [waiting] });
    expect(result.lines).toMatchObject([{ rule, points }]);
    expect(result.score).toBe(points);
    expect(result.flaggedLine !== null).toBe(points > 1);
  });

  it.each([
    ["1 ms under 180 days", 180 * DAY_MS - 1, 0],
    ["exactly 180 days", 180 * DAY_MS, 0],
    ["1 ms over 180 days", 180 * DAY_MS + 1, 2],
  ])("a release that is %s old", (_name, age, score) => {
    const overdue = { latestPublishedAt: ago(age), lastCommitAt: NOW };
    expect(scoreOf({ status: "maintained", ...overdue })).toBe(score);
  });

  it.each([
    ["1 ms before the release", -1, 0],
    ["at the moment of the release", 0, 0],
    ["1 ms after the release", 1, 2],
  ])("the last commit %s", (_name, offset, score) => {
    const released = days(200);
    const lastCommitAt = new Date(released.getTime() + offset);
    expect(scoreOf({ status: "maintained", latestPublishedAt: released, lastCommitAt })).toBe(
      score,
    );
  });
});

describe("what a rule needs", () => {
  it.each([
    ["released", 2],
    ["maintained", 2],
    ["idea", 0],
    ["building", 0],
    ["archived", 0],
  ] as const)("an overdue release of an app that is %s: %i", (status, score) => {
    expect(scoreOf({ status, latestPublishedAt: days(181), lastCommitAt: days(1) })).toBe(score);
  });

  it.each([
    ["a draft", { isDraft: true }],
    ["by the owner or a bot", { isCommunity: false }],
    ["answered by the owner", { firstOwnerResponseAt: days(19) }],
  ])("an item that is %s does not wait", (_name, changes) => {
    for (const waiting of [pr(20 * DAY_MS, changes), issue(20 * DAY_MS, changes)]) {
      expect(attentionOf({ items: [waiting] })).toEqual(attentionOf({}));
    }
  });

  it("a pull request that left draft waits since then", () => {
    const readyAt = days(7);
    const result = attentionOf({ items: [pr(30 * DAY_MS, { readyAt })] });
    expect(result.lines).toMatchObject([{ rule: "pr_waiting", waitingSince: readyAt }]);
    expect(result.oldestWaitingSince).toEqual(readyAt);
  });
});

describe("missing data gives no points", () => {
  it.each<[string, Partial<AttentionFacts>]>([
    ["no release", { latestPublishedAt: null, lastCommitAt: days(1) }],
    ["no last commit", { latestPublishedAt: days(181), lastCommitAt: null }],
  ])("%s", (_name, changes) => {
    expect(attentionOf({ status: "maintained", ...changes })).toMatchObject({
      score: 0,
      lines: [],
    });
  });
});

describe("the breakdown", () => {
  it("breakdown points add up to the score", () => {
    const result = attentionOf(EVERYTHING);
    expect(result.score).toBe(5 + 5 + 1 + 3 + 1 + 4 + 2);
    expect(sumOf(result)).toBe(result.score);
  });

  it("has one line per item and rule, in the order of the contract, longest wait first", () => {
    const line = (rule: string, points: number, number: number, itemKind: string, since: Date) => ({
      rule,
      points,
      itemKind,
      itemNumber: number,
      waitingSince: since,
      url: `https://github.example/items/${number}`,
    });
    const noItem = { itemKind: null, itemNumber: null, waitingSince: null, url: null };

    expect(attentionOf(EVERYTHING).lines).toEqual([
      line("pr_waiting_over_7_days", 5, 4, "pull_request", days(9)),
      line("pr_waiting_over_7_days", 5, 5, "pull_request", days(8)),
      line("pr_waiting", 1, 6, "pull_request", days(2)),
      line("issue_waiting_over_48_hours", 3, 7, "issue", days(3)),
      line("issue_waiting", 1, 8, "issue", ago(HOUR_MS)),
      { rule: "sync_error", points: 4, ...noItem },
      { rule: "release_overdue", points: 2, ...noItem },
    ]);
  });

  it("does not depend on the order of the items, also when they wait equally long", () => {
    const items = [
      issue(9 * DAY_MS, { number: 1 }),
      pr(9 * DAY_MS, { number: 3 }),
      pr(9 * DAY_MS, { number: 2 }),
    ];
    const result = attentionOf({ items });
    expect(result.lines.map((line) => line.itemNumber)).toEqual([2, 3, 1]);
    expect(result.flaggedLine).toMatchObject({ itemKind: "pull_request", itemNumber: 2 });
    expect(attentionOf({ items: items.toReversed() })).toEqual(result);
  });

  it("an archived app has no lines, but says that it is archived", () => {
    const { oldestWaitingSince, ...result } = attentionOf({ ...EVERYTHING, status: "archived" });
    expect(result).toEqual({ score: 0, isArchived: true, lines: [], flaggedLine: null });
    // Its items are in the inbox, and the tie-break of FR-8 asks for the inbox.
    expect(oldestWaitingSince).toEqual(days(9));
  });

  it("is empty without anything that needs attention", () => {
    expect(attentionOf({})).toEqual({
      score: 0,
      isArchived: false,
      lines: [],
      flaggedLine: null,
      oldestWaitingSince: null,
    });
  });
});

describe("the order", () => {
  /** Alike in everything but the ID. */
  const app = (id: string, changes: Partial<AttentionRank> = {}): AttentionRank => ({
    id,
    score: 5,
    oldestWaitingSince: null,
    lastCommitAt: null,
    name: "same",
    ...changes,
  });
  const permutations = <T>(list: readonly T[]): T[][] =>
    list.length === 0
      ? [[]]
      : list.flatMap((first, index) =>
          permutations(list.toSpliced(index, 1)).map((rest) => [first, ...rest]),
        );
  /** Sorts every arrangement of the apps and expects the arrangement that is given. */
  const expectOrder = (expected: readonly AttentionRank[]) => {
    const ids = expected.map(({ id }) => id);
    for (const arrangement of permutations(expected)) {
      expect(arrangement.toSorted(compareByAttention).map(({ id }) => id)).toEqual(ids);
    }
  };

  it("the order is B, A, C", () => {
    const ranked = (id: string, changes: Partial<AttentionFacts>) => {
      const { score, oldestWaitingSince } = attentionOf(changes);
      return app(id, { score, oldestWaitingSince, name: id });
    };
    const a = ranked("A", { items: [pr(10 * DAY_MS)] });
    const b = ranked("B", {
      items: [issue(3 * DAY_MS, { number: 1 }), issue(3 * DAY_MS, { number: 2 })],
    });
    const c = ranked("C", { hasSyncError: true, items: [pr(2 * DAY_MS)] });

    expect([a.score, b.score, c.score]).toEqual([5, 6, 5]);
    expectOrder([b, a, c]);
  });

  it("the higher score wins over everything else", () => {
    const rest = { oldestWaitingSince: days(90), lastCommitAt: NOW, name: "a" };
    expectOrder([app("2", { score: 10, name: "z" }), app("1", { score: 9, ...rest })]);
  });

  it("then the longest wait, and no waiting item comes last", () => {
    const rest = { lastCommitAt: NOW, name: "a" };
    expectOrder([
      app("3", { oldestWaitingSince: days(3), name: "z" }),
      app("2", { oldestWaitingSince: days(2), ...rest }),
      app("1", rest),
    ]);
  });

  it("then the later commit, and an unknown one comes last", () => {
    expectOrder([
      app("3", { lastCommitAt: days(1), name: "z" }),
      app("2", { lastCommitAt: days(2), name: "b" }),
      app("1", { name: "a" }),
    ]);
  });

  it("then the name from A to Z, whatever its case or script", () => {
    const names = ["alpha", "Beta", "beta-2", "GAMMA", "zeta", "Éclair", "Ωmega", "แอป", "应用"];
    expectOrder(names.slice(0, 5).map((name, index) => app(String(9 - index), { name })));
    expectOrder(names.slice(4).map((name, index) => app(String(9 - index), { name })));
  });

  it("orders names by code point, as the database does", () => {
    // U+FF21 comes before U+1F680, whose first UTF-16 unit is the smaller one.
    expectOrder([app("3", { name: "a" }), app("2", { name: "\uFF21" }), app("1", { name: "🚀" })]);
    expectOrder([app("2", { name: "app" }), app("1", { name: "app-2" })]);
  });

  it("then the ID, for names that are equal or differ only in case", () => {
    expectOrder([app("1", { name: "Same" }), app("2", { name: "same" }), app("3")]);
    expect(compareByAttention(app("1"), app("1"))).toBe(0);
  });
});
