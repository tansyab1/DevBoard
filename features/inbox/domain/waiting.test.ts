import { describe, expect, test } from "vitest";
import { deriveAttention } from "@/features/portfolio/domain/attention";
import { authorsOfTurn, isFirstTimeContributor, type EarlierItem } from "./first-time";
import {
  isCommunityAuthor,
  isInInbox,
  isOverThreshold,
  isWaiting,
  waitingSince,
  type InboxFacts,
} from "./waiting";

const OWNER_ID = 1;
const CONTRIBUTOR = { id: 2, isBot: false };
const NOW = new Date("2026-12-29T12:00:00Z");
const HOUR = 3_600_000;
const DAY = 24 * HOUR;
const before = (ms: number) => new Date(NOW.getTime() - ms);

const facts = (extra: Partial<InboxFacts> = {}): InboxFacts => ({
  state: "open",
  isDraft: false,
  author: CONTRIBUTOR,
  firstOwnerResponseAt: null,
  isAppVisible: true,
  ...extra,
});

describe("membership (R-027)", () => {
  // An issue and a pull request follow the same rule. What another user wrote is no fact of the item.
  test.each<[string, Partial<InboxFacts>, boolean]>([
    ["an open issue by a contributor, no owner comment", {}, true],
    ["an open issue by a contributor, answered by another user", {}, true],
    ["an open issue that the owner has commented on", { firstOwnerResponseAt: NOW }, false],
    ["an open PR by a contributor, not reviewed", {}, true],
    ["an open PR with an owner review or review comment", { firstOwnerResponseAt: NOW }, false],
    ["a draft PR", { isDraft: true }, false],
    ["an item by the owner", { author: { id: OWNER_ID, isBot: false } }, false],
    ["an item by a `[bot]` account", { author: { id: 3, isBot: true } }, false],
    ["an item in a hidden app", { isAppVisible: false }, false],
    ["a closed issue", { state: "closed" }, false],
    ["a merged PR", { state: "merged" }, false],
    ["an item whose author deleted the account", { author: null }, true],
  ])("%s", (_, extra, isIn) => {
    expect(isInInbox(facts(extra), OWNER_ID)).toBe(isIn);
  });

  test("an item in a hidden app still waits, it is only not shown", () => {
    expect(isWaiting(facts({ isAppVisible: false }), OWNER_ID)).toBe(true);
  });

  test("another member of the organisation is community", () => {
    expect(isCommunityAuthor({ id: 4, isBot: false }, OWNER_ID)).toBe(true);
  });
});

describe("since when an item waits", () => {
  const openedAt = before(10 * DAY);

  test("waits since ready_at after a draft", () => {
    const readyAt = before(DAY);
    expect(waitingSince({ openedAt, readyAt })).toEqual(readyAt);
  });

  test("waits since it was opened, if it never was a draft", () => {
    expect(waitingSince({ openedAt, readyAt: null })).toEqual(openedAt);
  });

  test.each([
    ["issue", 48 * HOUR],
    ["pull_request", 7 * DAY],
  ] as const)(
    "%s: over the threshold only after the limit, as in the attention score",
    (kind, limit) => {
      for (const [waited, isOver] of [
        [limit - 1, false],
        [limit, false],
        [limit + 1, true],
      ] as const) {
        const since = before(waited);
        expect(isOverThreshold({ kind, waitingSince: since }, NOW)).toBe(isOver);
        const item = { kind, number: 1, url: "", isDraft: false, isCommunity: true };
        const attention = deriveAttention(
          {
            status: "released",
            items: [{ ...item, openedAt: since, readyAt: null, firstOwnerResponseAt: null }],
            hasSyncError: false,
            latestPublishedAt: null,
            lastCommitAt: null,
          },
          NOW,
        );
        expect(attention.flaggedLine !== null).toBe(isOver);
      }
    },
  );
});

describe("first-time contributor (R-027)", () => {
  const pr = (isMerged: boolean): EarlierItem => ({ kind: "pull_request", isMerged });
  const issue: EarlierItem = { kind: "issue", isMerged: false };

  test.each<[string, readonly EarlierItem[] | null, boolean]>([
    ["none", [], true],
    ["one unmerged PR", [pr(false)], true],
    ["one merged PR", [pr(true)], false],
    ["one issue", [issue], false],
    ["refused by GitHub", null, false],
    ["an unmerged PR and then an issue", [pr(false), issue], false],
  ])("earlier items: %s", (_, earlier, isShown) => {
    expect(isFirstTimeContributor(earlier)).toBe(isShown);
  });
});

describe("whose earlier items one job looks up", () => {
  const authors = (count: number) => Array.from({ length: count }, (_, index) => index);

  test.each([0, 1, 10, 15, 20])("all of %i authors", (count) => {
    expect(authorsOfTurn(authors(count), 7).toSorted((a, b) => a - b)).toEqual(authors(count));
  });

  test("the newest always, and each other one in its turn", () => {
    const turns = [0, 1, 2, 3].map((turn) => authorsOfTurn(authors(45), turn));
    for (const turn of turns) {
      expect(turn).toHaveLength(20);
      expect(turn.slice(0, 10)).toEqual(authors(10));
    }
    expect([...new Set(turns.flat())].toSorted((a, b) => a - b)).toEqual(authors(45));
  });
});
