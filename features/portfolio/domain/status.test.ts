import { describe, expect, expectTypeOf, it } from "vitest";
import type { components } from "@/platform/http/api-types.gen";
import { deriveStatus, latestPublishedAt, type AppStatus, type StatusFacts } from "./status";

const NOW = new Date("2026-03-01T12:00:00.000Z");
const DAY_MS = 24 * 60 * 60 * 1_000;
const RELEASED_LIMIT_MS = 30 * DAY_MS;

const ago = (ms: number): Date => new Date(NOW.getTime() - ms);
const days = (count: number): Date => ago(count * DAY_MS);

/** An active repository without a release, a stage or a known number of commits. */
const facts = (changes: Partial<StatusFacts> = {}): StatusFacts => ({
  isArchived: false,
  latestPublishedAt: null,
  workflowStage: null,
  commits: null,
  ...changes,
});
const statusOf = (changes: Partial<StatusFacts>): AppStatus => deriveStatus(facts(changes), NOW);

it("knows the five statuses of the API contract", () => {
  expectTypeOf<AppStatus>().toEqualTypeOf<components["schemas"]["AppStatus"]>();
});

/** The table of R-011, line by line and in its order. */
describe("the rule table of R-011", () => {
  it.each([
    // archived, release age in days, stage, commits, status
    [true, 3, "qa", 900, "archived"],
    [false, null, "design", 40, "idea"],
    [false, null, "specification", 40, "idea"],
    [false, null, null, 5, "idea"],
    [false, null, null, 6, "building"],
    [false, null, "implementation", 3, "building"],
    [false, 0, null, 900, "released"],
    [false, 30, null, 900, "released"],
    [false, 31, null, 900, "maintained"],
    [false, 3, "design", 40, "released"],
  ] as const)(
    "archived %s, release %s days ago, stage %s, %s commits: %s",
    (isArchived, releaseAge, workflowStage, commits, expected) => {
      const latest = releaseAge === null ? null : days(releaseAge);
      expect(statusOf({ isArchived, latestPublishedAt: latest, workflowStage, commits })).toBe(
        expected,
      );
    },
  );
});

/** FR-6 names five stages before implementation; the file has nine (R-020). */
describe("the workflow stage without a release", () => {
  it.each([
    ["intake", "idea"],
    ["product", "idea"],
    ["design", "idea"],
    ["architecture", "idea"],
    ["specification", "idea"],
    ["implementation", "building"],
    ["qa", "building"],
    ["deployment", "building"],
    ["maintenance", "building"],
  ] as const)("%s means %s, whatever the number of commits", (workflowStage, expected) => {
    for (const commits of [0, 5, 6, 900, null]) {
      expect(statusOf({ workflowStage, commits })).toBe(expected);
    }
  });

  it.each(["", "Design", " design", "done", "constructor"])(
    "an invalid stage is none: %j",
    (workflowStage) => {
      expect(statusOf({ workflowStage, commits: 5 })).toBe("idea");
      expect(statusOf({ workflowStage, commits: 6 })).toBe("building");
    },
  );
});

describe("boundaries", () => {
  it.each([
    [0, "idea"],
    [4, "idea"],
    [5, "idea"],
    [6, "building"],
  ] as const)("%i commits without a stage: %s", (commits, expected) => {
    expect(statusOf({ commits })).toBe(expected);
  });

  it.each([
    ["1 ms under 30 × 24 hours", RELEASED_LIMIT_MS - 1, "released"],
    ["exactly 30 × 24 hours", RELEASED_LIMIT_MS, "released"],
    ["1 ms over 30 × 24 hours", RELEASED_LIMIT_MS + 1, "maintained"],
    ["years", 2_000 * DAY_MS, "maintained"],
    ["less than nothing, because GitHub's clock is ahead", -1, "released"],
  ] as const)("a release age of %s: %s", (_name, age, expected) => {
    expect(statusOf({ latestPublishedAt: ago(age) })).toBe(expected);
  });
});

describe("the order of the rules", () => {
  it("archived wins over every other rule", () => {
    expect(statusOf({ isArchived: true, commits: 1 })).toBe("archived");
    expect(statusOf({ isArchived: true, workflowStage: "design" })).toBe("archived");
    expect(statusOf({ isArchived: true, workflowStage: "implementation" })).toBe("archived");
    expect(statusOf({ isArchived: true, latestPublishedAt: days(31) })).toBe("archived");
  });

  it("a release wins over an early stage and few commits", () => {
    expect(statusOf({ latestPublishedAt: days(31), workflowStage: "design" })).toBe("maintained");
    expect(statusOf({ latestPublishedAt: days(1), commits: 1 })).toBe("released");
  });
});

describe("missing data", () => {
  it("an unknown number of commits never counts as progress", () => {
    expect(statusOf({ commits: null })).toBe("idea");
    expect(statusOf({ commits: null, workflowStage: "not a stage" })).toBe("idea");
  });

  it("does not hide what a release proves", () => {
    expect(statusOf({ latestPublishedAt: days(31), commits: null })).toBe("maintained");
  });
});

describe("the latest published release", () => {
  const release = (publishedAt: Date | null, isDraft = false) => ({ publishedAt, isDraft });

  it("pre-releases count and drafts do not", () => {
    const preRelease = { ...release(days(3)), isPrerelease: true };
    expect(statusOf({ latestPublishedAt: latestPublishedAt([preRelease]) })).toBe("released");

    // A draft that was published before still has its old date.
    for (const draft of [release(null, true), release(days(3), true), release(days(90), true)]) {
      const latest = latestPublishedAt([draft]);
      expect(statusOf({ latestPublishedAt: latest, commits: 5 })).toBe("idea");
      expect(statusOf({ latestPublishedAt: latest, commits: 900 })).toBe("building");
    }
  });

  it("is the newest one in any order, and a newer draft does not hide it", () => {
    const list = [release(days(40)), release(days(2), true), release(days(10)), release(days(90))];
    expect(latestPublishedAt(list)).toEqual(days(10));
    expect(latestPublishedAt(list.toReversed())).toEqual(days(10));
  });

  it("is null without a release, and for a release without a date", () => {
    expect(latestPublishedAt([])).toBeNull();
    expect(latestPublishedAt([release(null)])).toBeNull();
  });
});
