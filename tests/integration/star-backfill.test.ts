import { eq, sql } from "drizzle-orm";
import { beforeEach, describe, expect, test, vi } from "vitest";
import { queueStarBackfill } from "@/features/trends/application/ports/queue-backfill";
import { writeWithLock } from "@/platform/db/instance-lock";
import {
  apps,
  instanceState,
  metricSnapshots,
  rateLimitState,
  starBackfills,
  starHistoryDays,
} from "@/platform/db/schema";
import { GatewayError } from "@/platform/github/gateway";
import { starBackfill } from "@/worker/handlers/star-backfill";
import { ago, DAY, expectNoTrace, HOUR, MINUTE, SCHEDULED } from "./support/app-sync";
import { UNTIL } from "./support/jobs";
import { setupPostgres } from "./support/postgres";
import { present } from "./support/schema";
import {
  COUNT,
  daysAgo,
  daysOfAges,
  HISTORY,
  startStarWorld,
  sumOf,
  WEEK,
  type StarWorld,
} from "./support/star-backfill";

/* R-025 and "Star history" of ADR-0005. The rules for one answer are in features/trends/domain/stars.test.ts. */

const postgres = setupPostgres();
let world: StarWorld;
beforeEach(async () => {
  world = await startStarWorld(postgres);
});

/** 120 stars over three pages of 30 weeks. */
const THREE_PAGES = daysOfAges({ 1: 20, 2: 7, 40: 30, 230: 13, 300: 25, 440: 24, 500: 1 });
const YOUNG = daysOfAges({ 1: 20, 9: 100 });
const fullPassIsDue = () => world.makeDue({ lastFullSyncAt: ago(DAY + MINUTE) });
/** A daily full pass, and then the job that it has queued. */
async function nextDay(): Promise<void> {
  await world.owner.execute(
    sql`update pgboss.job set state = 'completed' where name = 'star-backfill'`,
  );
  await fullPassIsDue();
  await world.run(SCHEDULED);
  world.requests();
}
const waitingJobs = async () => {
  const { rows } = await world.owner.execute<{ n: number }>(sql`
    select count(*)::int as n from pgboss.job where name = 'star-backfill' and state = 'created'`);
  return rows[0]?.n;
};
const errorState = async () => {
  const { consecutiveFailures, lastErrorCode } = await world.row();
  return [consecutiveFailures, lastErrorCode];
};

/** Ends the job after the request with this number for a page. */
const stopAfterPage = async (page: number) => {
  const stop = new AbortController();
  let asked = 0;
  const gateway = world.watched({
    asked: (name) => {
      if (name !== HISTORY || (asked += 1) <= page) return;
      stop.abort(new Error("stop"));
      stop.signal.throwIfAborted();
    },
  });
  await expect(world.backfill({ gateway, signal: stop.signal })).rejects.toThrow("stop");
};

describe("a backfill", () => {
  test("stores the stars of each day before the first snapshot, and no others", async () => {
    await world.imported({ ...THREE_PAGES, [daysAgo(0)]: 5 });
    await world.backfill();
    expect(await world.history()).toEqual(THREE_PAGES);
    expect(await world.progress()).toMatchObject({
      ...{ status: "complete", errorCode: null, totalAtStart: 125 },
      ...{ historyTotal: 125, comparedTotal: 125, comparedAt: expect.any(Date) as Date },
    });
    expect(await world.owner.select().from(metricSnapshots)).toMatchObject([
      { day: daysAgo(0), stars: 125 },
    ]);
  });

  test.each([-480, 480, -719, 719])("a week starts %s minutes from midnight UTC", async (by) => {
    world.control.setStarWeeks({ offsetMinutes: by });
    await world.imported(THREE_PAGES);
    await world.backfill();
    expect(await world.history()).toEqual(THREE_PAGES);
  });

  test("the first snapshot can be older than the row of the backfill", async () => {
    await world.imported({ ...THREE_PAGES, ...daysOfAges({ 20: 4 }) });
    await world.firstSnapshotIs(39);
    await world.owner
      .insert(metricSnapshots)
      .values({ appId: world.appIdOf(), day: daysAgo(3), stars: 1 });
    await world.backfill();
    // The stars of 40 days ago are the last before it. Later ones are in the snapshots.
    expect(await world.history()).toEqual(
      daysOfAges({ 40: 30, 230: 13, 300: 25, 440: 24, 500: 1 }),
    );
    expect(await world.progress()).toMatchObject({ historyTotal: 124, comparedTotal: 124 });
  });

  test("pays with the star share, and asks for no person who starred", async () => {
    await world.imported(THREE_PAGES);
    const purposes = new Set<string>();
    const names = new Set<string>();
    const gateway = world.watched({
      asked: (name, { purpose }) => {
        purposes.add(purpose);
        names.add(name);
      },
    });
    await world.backfill({ gateway });
    expect([...purposes]).toEqual(["star_history"]);
    expect([...names].sort()).toEqual([COUNT, HISTORY, "Repository"].sort());
    expect(world.control.requests({ kind: "stargazer_list" })).toEqual([]);
  });

  test("a repository that stays without a star is complete at once and never asked about", async () => {
    await world.imported({});
    expect(await world.progress()).toMatchObject({ status: "complete", totalAtStart: 0 });
    expect(await world.queuedBackfills()).toEqual([]);
    for (let day = 0; day < 3; day += 1) {
      await nextDay();
      expect(await waitingJobs()).toBe(0);
    }
    await world.backfill();
    expect(world.requests()).toEqual([]);
    expect(await world.progress()).toMatchObject({ status: "complete", comparedTotal: null });
  });

  test("its first star makes the next full pass compare, also stars that came and went before", async () => {
    await world.imported({});
    // GitHub's history can still have the star that was taken back before the import.
    world.setStars(daysOfAges({ 0: 1, 9: 1 }), 1);
    await nextDay();
    expect(await waitingJobs()).toBe(1);
    await world.backfill();
    expect(await world.history()).toEqual(daysOfAges({ 9: 1 }));
    expect(await world.progress()).toMatchObject({
      ...{ status: "complete", historyTotal: 2, comparedTotal: 1 },
    });
    world.setStars(daysOfAges({ 0: 1 }));
    await nextDay();
    await world.backfill();
    expect(await world.progress()).toMatchObject({ historyTotal: 1, comparedTotal: 1 });
    await nextDay();
    expect(await waitingJobs()).toBe(0);
  });

  test("three stars that are all gone before the first check are an empty history, not a false zero", async () => {
    await world.imported(daysOfAges({ 9: 3 }));
    world.setStars({}, 0);
    await world.backfill();
    expect(await world.history()).toEqual({});
    expect(await world.progress()).toMatchObject({
      ...{ status: "complete", totalAtStart: 3, historyTotal: 0, comparedTotal: 0 },
    });
    await nextDay();
    expect(await waitingJobs()).toBe(0);
  });

  test("a complete one is not read again", async () => {
    await world.imported(YOUNG);
    await world.backfill();
    world.requests();
    await world.backfill();
    expect(world.requests()).toEqual([]);
  });
});

describe("never a false zero", () => {
  const badWeek = { week: Date.parse("2026-12-06") / 1_000, total: 3, days: [1, 0, 0, 0, 0, 0, 0] };
  const answers = {
    "an empty list": { type: "answer", status: 200, body: [] },
    "a week whose days do not add up": { type: "answer", status: 200, body: [badWeek] },
    "403": { type: "answer", status: 403 },
    "404": { type: "answer", status: 404 },
    "422": { type: "answer", status: 422 },
  } as const;
  const codes: Record<string, string> = {
    "an empty list": "invalid_response",
    "a week whose days do not add up": "invalid_response",
    "only zeros": "invalid_response",
  };

  test.each([...Object.keys(answers), "only zeros"])(
    "%s keeps nothing, fails, and the next day tries again",
    async (name) => {
      await world.imported(YOUNG, 120);
      const errorCode = codes[name] ?? "github_error";
      if (name === "only zeros") world.setStars({}, 120);
      else
        world.control.addFault({
          match: { kind: "star_history" },
          effect: answers[name as keyof typeof answers],
          times: 20,
        });
      await expect(world.backfill()).rejects.toMatchObject({ message: errorCode });
      expect(await world.history()).toEqual({});
      expect(await world.progress()).toMatchObject({ status: "failed", nextPage: 1, errorCode });
      expect(await errorState()).toEqual([0, null]);

      world.control.clearFaults();
      world.setStars(YOUNG);
      await nextDay();
      expect(await waitingJobs()).toBe(1);
      await world.backfill();
      expect(await world.history()).toEqual(YOUNG);
      expect(await world.progress()).toMatchObject({ status: "complete", errorCode: null });
      expect((await world.row()).stars).toBe(120);
    },
  );

  test.each([...Object.keys(answers), "202", "only zeros"])(
    "%s in a repeated check keeps the complete history, and the next day tries again",
    async (name) => {
      await world.imported(YOUNG, 121);
      await world.backfill();
      const before = await world.progress();
      expect(before).toMatchObject({ status: "complete", historyTotal: 120, comparedTotal: 121 });
      await nextDay();
      if (name === "only zeros") world.setStars({}, 121);
      else
        world.control.addFault({
          match: { kind: "star_history" },
          effect:
            name === "202"
              ? { type: "answer", status: 202 }
              : answers[name as keyof typeof answers],
          times: 20,
        });
      const message = name === "202" ? "invalid_response" : (codes[name] ?? "github_error");
      await expect(world.backfill()).rejects.toMatchObject({ message });
      expect(await world.history()).toEqual(YOUNG);
      expect(await world.progress()).toEqual(before);
      expect(world.logged.join("\n")).toContain("a star backfill failed");

      world.control.clearFaults();
      world.setStars(YOUNG);
      await nextDay();
      expect(await waitingJobs()).toBe(1);
      await world.backfill();
      expect(await world.progress()).toMatchObject({ historyTotal: 120, comparedTotal: 120 });
    },
  );

  test("a wrong second page also removes what the first one gave", async () => {
    await world.imported(THREE_PAGES);
    let pages = 0;
    const gateway = world.watched({
      asked: (name) => {
        if (name === HISTORY && ++pages === 2) throw new GatewayError("refused", { status: 422 });
      },
    });
    await expect(world.backfill({ gateway })).rejects.toMatchObject({ message: "github_error" });
    expect(await world.history()).toEqual({});
    expect(await world.progress()).toMatchObject({ status: "failed", nextPage: 1 });
  });

  test.each([
    ["the same page", { page: "1" }],
    ["a page further on", { page: "3" }],
  ])("a link to %s is a wrong answer", async (_name, nextPage) => {
    await world.imported(THREE_PAGES);
    const gateway = world.watched({
      answered: (name, answer) => (name === HISTORY ? { ...(answer as object), nextPage } : answer),
    });
    await expect(world.backfill({ gateway })).rejects.toMatchObject({
      message: "invalid_response",
    });
    expect(await world.history()).toEqual({});
  });
});

describe("the total check", () => {
  test("a history of 118 and a count of 120 are both kept until they agree", async () => {
    const short = daysOfAges({ 1: 18, 9: 100 });
    await world.imported(short, 120);
    await world.backfill();
    expect(await world.history()).toEqual(short);
    const differs = { status: "complete", historyTotal: 118, comparedTotal: 120 };
    expect(await world.progress()).toMatchObject(differs);

    await nextDay();
    expect(await waitingJobs()).toBe(1);
    await world.backfill();
    expect(await world.progress()).toMatchObject(differs);

    // GitHub's history was a little behind its count.
    world.setStars(YOUNG);
    await nextDay();
    await world.backfill();
    expect(await world.progress()).toMatchObject({ historyTotal: 120, comparedTotal: 120 });
    // Otherwise the chart would go on without the two stars, and say nothing.
    expect(await world.history()).toEqual(YOUNG);
    await nextDay();
    expect(await waitingJobs()).toBe(0);
  });

  test("a day that has lost its stars goes away", async () => {
    await world.imported(daysOfAges({ 1: 20, 5: 3, 9: 100 }), 120);
    await world.backfill();
    expect(await world.progress()).toMatchObject({ historyTotal: 123, comparedTotal: 120 });
    world.setStars(YOUNG);
    await nextDay();
    await world.backfill();
    expect(await world.history()).toEqual(YOUNG);
  });

  test("a star after the import and before the end is no difference", async () => {
    await world.imported(YOUNG);
    world.control.addStars({ repository: world.repositoryOf(), count: 2 });
    await world.backfill();
    expect(await world.progress()).toMatchObject({
      ...{ totalAtStart: 120, historyTotal: 122, comparedTotal: 122 },
    });
    expect(await world.history()).toEqual(YOUNG);
  });

  test("a star between the two counts makes it count again", async () => {
    await world.imported(YOUNG);
    const act = () => world.control.addStars({ repository: world.repositoryOf() });
    await world.backfill({ gateway: world.interruptedAt(COUNT, act) });
    expect(await world.progress()).toMatchObject({ historyTotal: 121, comparedTotal: 121 });
    expect(world.requests().filter((kind) => kind === "star_count")).toHaveLength(4);
  });

  test("a count that never rests skips the check until the next day", async () => {
    await world.imported(YOUNG);
    const gateway = world.watched({
      answered: (name, answer) => {
        if (name === COUNT) world.control.addStars({ repository: world.repositoryOf() });
        return answer;
      },
    });
    await world.backfill({ gateway });
    expect(world.requests().filter((kind) => kind === "star_count")).toHaveLength(6);
    expect(await world.progress()).toMatchObject({
      ...{ status: "complete", historyTotal: null, comparedTotal: null, comparedAt: null },
    });
    expect(await world.history()).toEqual(YOUNG);
    await nextDay();
    expect(await waitingJobs()).toBe(1);
    await world.backfill();
    expect(await world.progress()).toMatchObject({ historyTotal: 126, comparedTotal: 126 });
  });

  test("a first snapshot that page 1 no longer reaches has each week counted once", async () => {
    await world.imported(THREE_PAGES);
    await world.firstSnapshotIs(260);
    await world.backfill();
    expect(await world.progress()).toMatchObject({ historyTotal: 120, comparedTotal: 120 });
    expect(await world.history()).toEqual(daysOfAges({ 300: 25, 440: 24, 500: 1 }));
  });

  /** Adds a star while each page behind the first is read, as a busy repository gets them. */
  const busyBehindPage1 = () =>
    world.watched({
      asked: (name, request) => {
        if (name === HISTORY && "parameters" in request && Number(request.parameters?.page) > 1)
          world.control.addStars({ repository: world.repositoryOf() });
      },
    });

  test("a repeated check of a busy repository counts around page 1, not around all pages", async () => {
    await world.imported(THREE_PAGES, 121);
    await world.backfill();
    expect(await world.progress()).toMatchObject({ historyTotal: 120, comparedTotal: 121 });
    world.setStars(THREE_PAGES);
    await nextDay();
    await world.backfill({ gateway: busyBehindPage1() });
    expect(world.requests().filter((kind) => kind === "star_count")).toHaveLength(2);
    expect(await world.progress()).toMatchObject({ historyTotal: 120, comparedTotal: 120 });
    expect(await world.history()).toEqual(THREE_PAGES);
  });

  test("a repeated check without two equal counts keeps the days and the totals", async () => {
    await world.imported(YOUNG, 121);
    await world.backfill();
    const before = await world.progress();
    world.setStars(daysOfAges({ 1: 20, 5: 3, 9: 100 }));
    await nextDay();
    const gateway = world.watched({
      answered: (name, answer) => {
        if (name === COUNT) world.control.addStars({ repository: world.repositoryOf() });
        return answer;
      },
    });
    await world.backfill({ gateway });
    expect(await world.progress()).toEqual(before);
    expect(await world.history()).toEqual(YOUNG);
  });

  test("a history that is cut after its first page is not taken for the whole", async () => {
    await world.imported(THREE_PAGES);
    // As from a server that has more pages and does not link to them.
    const gateway = world.watched({
      answered: (name, answer) =>
        name === HISTORY ? { ...(answer as object), nextPage: null } : answer,
    });
    await expect(world.backfill({ gateway })).rejects.toMatchObject({
      message: "invalid_response",
    });
    expect(await world.history()).toEqual({});
    expect(await world.progress()).toMatchObject({ status: "failed", nextPage: 1 });
  });

  test("a repeated check that gets no answer keeps the history that is there", async () => {
    await world.imported(YOUNG, 121);
    await world.backfill();
    const before = await world.progress();
    world.control.addFault({
      match: { kind: "star_history" },
      effect: { type: "answer", status: 500 },
      times: 20,
    });
    await expect(world.backfill()).rejects.toMatchObject({ message: "github_unavailable" });
    expect(await world.progress()).toEqual(before);
    expect(await world.history()).toEqual(YOUNG);
  });
});

describe("stop and resume", () => {
  test("stop and resume over a new week", async () => {
    await world.imported(THREE_PAGES);
    await stopAfterPage(1);
    expect(await world.progress()).toMatchObject({ status: "running", nextPage: 2 });
    expect(world.pages()).toEqual([1]);

    world.pass(WEEK);
    world.control.addStars({ repository: world.repositoryOf(), count: 3 });
    await world.backfill();
    // Page 1 again only for the total check.
    expect(world.pages()).toEqual([2, 3, 1]);
    expect(await world.history()).toEqual(THREE_PAGES);
    expect(await world.progress()).toMatchObject({
      ...{ status: "complete", historyTotal: 123, comparedTotal: 123 },
    });
  });

  test("a star that is taken back between two readings of a week goes away", async () => {
    await world.imported(THREE_PAGES);
    await stopAfterPage(1);
    // This week moves from page 1 to page 2, and has lost its star.
    const edge = daysOfAges({ 206: 1 });
    await world.owner
      .insert(starHistoryDays)
      .values(
        Object.entries(edge).map(([day, newStars]) => ({ appId: world.appIdOf(), day, newStars })),
      );
    world.pass(WEEK);
    await world.backfill();
    expect(await world.history()).toEqual(THREE_PAGES);
  });

  test.each([
    ["a server error", { type: "answer", status: 500 }, "github_unavailable"],
    ["no answer", { type: "disconnect" }, "connection_error"],
  ] as const)("%s keeps the pages for the next day", async (_name, effect, errorCode) => {
    await world.imported(THREE_PAGES);
    let isAdded = false;
    const gateway = world.interruptedAt("Repository", () => {
      if (isAdded) return;
      isAdded = true;
      world.control.addFault({ match: { kind: "star_history" }, effect, times: 20 });
    });
    await expect(world.backfill({ gateway })).rejects.toMatchObject({ message: errorCode });
    expect(await world.progress()).toMatchObject({ status: "failed", nextPage: 2, errorCode });
    expect(await errorState()).toEqual([0, null]);
    world.control.clearFaults();
    await nextDay();
    world.pages();
    await world.backfill();
    expect(world.pages()).toEqual([2, 3, 1]);
    expect(await world.history()).toEqual(THREE_PAGES);
  });

  test("a job whose turn is over hands on, and the next one goes on from there", async () => {
    await world.imported(THREE_PAGES);
    await world.owner.execute(
      sql`update pgboss.job set state = 'active' where name = 'star-backfill'`,
    );
    const turn = new AbortController();
    const timeout = vi.spyOn(AbortSignal, "timeout").mockReturnValueOnce(turn.signal);
    const gateway = world.interruptedAt("Repository", () => turn.abort(new Error("over")));
    // This page was read, and is read again: its write comes after the end.
    await world.backfill({ gateway });
    expect(timeout).toHaveBeenCalledWith(12 * MINUTE);
    timeout.mockRestore();
    expect(await waitingJobs()).toBe(1);
    await world.backfill();
    expect(await world.history()).toEqual(THREE_PAGES);
  });
});

describe("the budget", () => {
  const spend = (resource: "rest" | "graphql") =>
    world.owner
      .update(rateLimitState)
      .set({ used: 2_400, resetAt: ago(-HOUR), refilledAt: ago(0) })
      .where(eq(rateLimitState.resource, resource));
  const roomAgain = () => world.owner.update(rateLimitState).set({ used: 0, starTokens: 8 });

  test("the budget is reached: it pauses, the scheduled sync goes on, and it resumes", async () => {
    await world.imported(THREE_PAGES);
    await spend("rest");
    let syncs = 0;
    const clock = {
      now: () => 0,
      wait: async (ms: number) => {
        expect(ms).toBeGreaterThanOrEqual(1_000);
        expect(ms).toBeLessThanOrEqual(MINUTE);
        expect(world.pages()).toEqual([]);
        if ((syncs += 1) < 3) return;
        // What the star history may not use is there for the scheduled sync.
        await world.owner.update(rateLimitState).set({ scheduledTokens: 60 });
        await world.makeDue();
        const before = (await world.row()).lastSyncedAt;
        await world.run(SCHEDULED);
        expect((await world.row()).lastSyncedAt).not.toEqual(before);
        world.pages();
        await roomAgain();
      },
    };
    await world.backfill({ clock });
    expect(syncs).toBe(3);
    expect(await world.history()).toEqual(THREE_PAGES);
  });

  test("it waits for its even release, page by page", async () => {
    const long = Object.fromEntries(
      Array.from({ length: 20 }, (_, index) => [daysAgo(200 * index + 1), index + 1]),
    );
    await world.imported(long);
    await world.owner.update(rateLimitState).set({ starTokens: 0, refilledAt: ago(0) });
    await world.backfill();
    expect(world.pausedFor.length).toBeGreaterThan(5);
    expect(await world.history()).toEqual(long);
    expect(await world.progress()).toMatchObject({
      status: "complete",
      comparedTotal: sumOf(long),
    });
  });

  test("a pause that GitHub asks for is waited for", async () => {
    await world.imported(YOUNG);
    world.control.addFault({
      match: { kind: "star_history" },
      effect: { type: "answer", status: 429, headers: { "retry-after": "90" } },
      times: 1,
    });
    await world.backfill();
    expect(world.pausedFor.reduce((sum, ms) => sum + ms, 0)).toBeGreaterThanOrEqual(90_000);
    expect(await world.progress()).toMatchObject({ status: "complete" });
  });

  test("an outage that is known is waited for", async () => {
    await world.imported(YOUNG);
    let refused = 0;
    const gateway = world.watched({
      asked: (name) => {
        if (name !== HISTORY || (refused += 1) > 2) return;
        throw new GatewayError(refused === 1 ? "github_unavailable" : "not_tested");
      },
    });
    await world.backfill({ gateway });
    expect(world.pausedFor.slice(0, 2)).toEqual([MINUTE, MINUTE]);
    expect(await world.history()).toEqual(YOUNG);
  });
});

describe("the app changes meanwhile", () => {
  const hidden = { visibility: "hidden", hiddenAt: new Date() } as const;

  test("a hidden app gets no further request, and its page is not stored", async () => {
    await world.imported(THREE_PAGES);
    await world.backfill({ gateway: world.interruptedAt(HISTORY, () => world.setApp(hidden)) });
    expect(world.pages()).toEqual([1]);
    expect(await world.history()).toEqual({});
    await world.setApp({ visibility: "visible", hiddenAt: null });
    await world.backfill();
    expect(await world.history()).toEqual(THREE_PAGES);
  });

  test("one that was hidden and is back is read again", async () => {
    await world.imported(YOUNG);
    const syncGeneration = sql`${apps.syncGeneration} + 2`;
    const act = () => world.owner.update(apps).set({ syncGeneration });
    await world.backfill({ gateway: world.interruptedAt(HISTORY, act) });
    // The fake repository is old enough for two pages. The first is not stored, so it is read again.
    expect(world.pages()).toEqual([1, 1, 2, 1]);
    expect(await world.history()).toEqual(YOUNG);
  });

  test("a new name is used from the next page on", async () => {
    await world.imported(THREE_PAGES);
    const act = async () => {
      world.control.updateRepository({ id: world.repositoryOf(), name: "renamed" });
      await world.setApp({ name: "renamed" });
    };
    const names: string[] = [];
    let isDone = false;
    const gateway = world.watched({
      asked: (name, { repository }) => {
        if (name === HISTORY) names.push(present(repository).name);
      },
      answered: async (name, answer) => {
        if (name === "Repository" && !isDone) {
          isDone = true;
          await act();
        }
        return answer;
      },
    });
    await world.backfill({ gateway });
    expect(names.slice(1)).toEqual(["renamed", "renamed", "renamed"]);
    expect(await world.history()).toEqual(THREE_PAGES);
  });

  test("the stars of another repository with the same name are not stored", async () => {
    await world.imported(YOUNG);
    const { name } = await world.row();
    world.control.updateRepository({ id: world.repositoryOf(), name: "moved" });
    const { id } = world.control.putRepository({ name });
    world.control.setStars({ repository: id, days: daysOfAges({ 3: 9 }) });
    await expect(world.backfill()).rejects.toMatchObject({ message: "github_error" });
    expect(await world.history()).toEqual({});
    expect(await world.progress()).toMatchObject({ status: "failed" });
  });

  test("another repository that gets the name during a repeated check changes nothing", async () => {
    await world.imported(YOUNG, 121);
    await world.backfill();
    const before = await world.progress();
    const { name } = await world.row();
    const act = () => {
      world.control.updateRepository({ id: world.repositoryOf(), name: "moved" });
      const { id } = world.control.putRepository({ name });
      world.control.setStars({ repository: id, days: daysOfAges({ 3: 121 }) });
    };
    // All that is read about stars is then right in itself, and of the other repository.
    const gateway = world.interruptedAt(HISTORY, act);
    await expect(world.backfill({ gateway })).rejects.toMatchObject({ message: "github_error" });
    expect(await world.progress()).toEqual(before);
    expect(await world.history()).toEqual(YOUNG);
  });

  test("two jobs for one app at the same time give the result of one", async () => {
    await world.imported(THREE_PAGES);
    const other = { ran: false };
    const gateway = world.interruptedAt("Repository", async () => {
      other.ran = true;
      await world.backfill();
    });
    await world.backfill({ gateway });
    expect(other.ran).toBe(true);
    expect(await world.history()).toEqual(THREE_PAGES);
    expect(await world.progress()).toMatchObject({ status: "complete", historyTotal: 120 });
  });

  test("a slower second job does not set the first one back", async () => {
    await world.imported(THREE_PAGES);
    const act = () => stopAfterPage(2);
    await world.backfill({ gateway: world.interruptedAt("Repository", act) });
    // The slow job read page 1, the other one pages 1 and 2. Page 1 at the end is the total check.
    expect(world.pages()).toEqual([1, 1, 2, 3, 1]);
    expect(await world.history()).toEqual(THREE_PAGES);
  });

  test("too many permissions stop the write, and the pages stay", async () => {
    await world.imported(THREE_PAGES);
    const gateway = world.interruptedAt("Repository", () => world.setStatus("excess_permissions"));
    await expect(world.backfill({ gateway })).rejects.toMatchObject({
      message: "connection_error",
    });
    expect(await world.history()).toEqual({});
  });
});

describe("which apps the daily full pass asks for", () => {
  test("a first sync, which is a full pass too, queues one job", async () => {
    await world.imported(YOUNG);
    expect(await world.queuedBackfills()).toEqual([{ appId: world.appIdOf() }]);
  });

  test("a failed or missing backfill runs again the next day", async () => {
    await world.imported(YOUNG);
    const set = (values: Partial<typeof starBackfills.$inferInsert>) =>
      world.owner.update(starBackfills).set(values);
    for (const status of ["failed", "pending", "running"] as const) {
      await set({ status });
      await nextDay();
      expect([status, await waitingJobs()]).toEqual([status, 1]);
    }
    await world.owner.delete(starBackfills);
    await nextDay();
    expect(await waitingJobs()).toBe(1);
    await world.backfill();
    expect(await world.history()).toEqual(YOUNG);
  });

  test("a missing backfill is begun by the port itself", async () => {
    await world.imported(YOUNG);
    await world.owner.delete(starBackfills);
    const appId = world.appIdOf();
    const [state] = await world.owner.select().from(instanceState);
    const generation = present(state).dataGeneration;
    const queued = await writeWithLock(world.app, { lock: "key share", generation }, (tx) =>
      queueStarBackfill(tx, { appId, jobs: { send: () => Promise.resolve("queued") } }),
    );
    expect(queued).toEqual({ outcome: "written", value: true });
    expect(await world.progress()).toMatchObject({ status: "pending", totalAtStart: 120 });
  });

  test("another sync than a full pass asks for none", async () => {
    await world.imported(YOUNG);
    await world.owner.execute(sql`delete from pgboss.job where name = 'star-backfill'`);
    await world.makeDue();
    await world.run(SCHEDULED);
    expect(await waitingJobs()).toBe(0);
  });
});

describe("the job", () => {
  test("a first sync at the fake runs the backfill through the real handler", async () => {
    world.setStars(THREE_PAGES);
    await world.jobs.work(starBackfill(world.context));
    await world.run(SCHEDULED);
    await vi.waitFor(async () => {
      expect(await world.progress()).toMatchObject({ status: "complete" });
    }, UNTIL);
    expect(await world.history()).toEqual(THREE_PAGES);
  });

  test("a failing star-history endpoint fails only its own job", async () => {
    await world.imported(YOUNG);
    world.control.addFault({
      match: { kind: "star_history" },
      effect: { type: "answer", status: 403 },
      times: 20,
    });
    await expect(world.backfill()).rejects.toThrow();
    await world.makeDue();
    await world.run(SCHEDULED);
    expect(await errorState()).toEqual([0, null]);
    expect(await world.owner.select().from(metricSnapshots)).toHaveLength(1);
  });

  test("no name of GitHub is in a log or a job", async () => {
    const { name } = await world.row();
    await world.imported(YOUNG);
    world.logged.length = 0;
    world.control.addFault({
      match: { kind: "star_history" },
      effect: { type: "answer", status: 422 },
      times: 20,
    });
    await expect(world.backfill()).rejects.toThrow();
    await expectNoTrace(world, name);
  });
});
