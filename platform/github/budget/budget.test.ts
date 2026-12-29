import { beforeEach, describe, expect, test } from "vitest";
import {
  ALL,
  answer,
  DAY,
  flush,
  granted,
  HOUR,
  LIMIT,
  MINUTE,
  NOW,
  newBudget,
  numbers,
  pass,
  refused,
  reserve,
  restRow,
  SECOND,
  secondary,
  sendAll,
  used,
  world,
  resetWorld,
} from "@/tests/unit/support/budget-world";
import type { Purpose } from "../gateway";
import { readLimitNumbers } from "../schemas";

beforeEach(resetWorld);

describe("the shares of ADR-0005", () => {
  test("never above 50%", async () => {
    const purposes: Purpose[] = ["scheduled", "manual", "webhook", "import", "star_history"];
    purposes.push("enrich", "reconcile", "probe", "revoke");
    let sent = 0;
    while (world.time < NOW + HOUR - MINUTE) {
      for (const purpose of purposes) sent += await sendAll(purpose, 40);
      await pass(20 * SECOND);
    }
    expect(sent).toBeLessThanOrEqual(ALL);
    // Nearly all of it can be used.
    expect(sent).toBeGreaterThan(ALL - 100);
  });

  test("scheduled share is protected", async () => {
    world.rows = { rest: restRow() };
    const others = await sendAll("manual", 3_000);
    // 50% without the 36% that are still to be released, and the 1.2% in the bucket.
    expect(others).toBeGreaterThanOrEqual(640);
    expect(others).toBeLessThan(700);

    let scheduled = 0;
    while (world.time < NOW + HOUR - 5 * SECOND) {
      scheduled += await sendAll("scheduled", 100);
      await sendAll("manual", 100);
      await pass(5 * SECOND);
    }
    expect(scheduled).toBeGreaterThan(LIMIT * 0.36 - 10);
    expect(used()).toBeLessThanOrEqual(ALL);
  });

  test("a 304 gives the token back", async () => {
    world.rows = { rest: restRow() };
    const reservation = granted(await reserve("scheduled"));
    expect(world.rows.rest).toMatchObject({ used: 1, scheduledTokens: 59 });
    await reservation.settle(answer({ status: 304 }));
    expect(world.rows.rest).toMatchObject({ used: 0, scheduledTokens: 60 });
  });

  // The reserve is 60 tokens here: the bucket is full, and the hour ends in a moment.
  test.each<[Purpose, number]>([
    ["star_history", 0.44 * LIMIT - 60],
    ["webhook", 0.47 * LIMIT - 60],
    ["enrich", 0.47 * LIMIT - 60],
    ["manual", ALL - 60],
    ["import", ALL - 60],
    ["scheduled", ALL],
    ["revoke", ALL],
    ["reconcile", ALL],
    ["probe", ALL],
  ])("%s may start until %d are used", async (purpose, most) => {
    const atEnd = { resetAt: NOW + 1 };
    world.rows = { rest: restRow({ ...atEnd, used: Math.floor(most) - 2 }) };
    expect((await reserve(purpose)).isGranted).toBe(true);
    world.rows = {
      rest: restRow({ ...atEnd, resetAt: world.time + 1, refilledAt: world.time, used: most }),
    };
    expect(refused(await reserve(purpose))).toEqual({
      isGranted: false,
      reason: "budget",
      expectedAt: new Date(world.time + 1),
    });
  });

  test("scheduled work and star history need a token of their own", async () => {
    world.rows = { rest: restRow({ scheduledTokens: 0, starTokens: 0 }) };
    // 1,800 and 250 tokens an hour
    const next = refused(await reserve("scheduled"));
    expect(next).toMatchObject({ reason: "budget", expectedAt: new Date(NOW + 2 * SECOND) });
    expect(refused(await reserve("star_history")).expectedAt).toEqual(new Date(NOW + 14_400));

    await pass(2 * SECOND);
    expect((await reserve("scheduled")).isGranted).toBe(true);
    expect((await reserve("scheduled")).isGranted).toBe(false);
  });

  test("a bucket holds at most 2 minutes' worth", async () => {
    world.rows = { rest: restRow({ scheduledTokens: 0, starTokens: 0, refilledAt: NOW - HOUR }) };
    expect(await sendAll("scheduled", 200)).toBeLessThan(70);
  });

  test("work that must not wait uses scheduled tokens if the shared part has no room", async () => {
    world.rows = { rest: restRow({ used: 1_000 }) };
    expect((await reserve("manual")).isGranted).toBe(false);
    for (const purpose of ["reconcile", "probe"] as const) {
      const before = world.rows.rest?.scheduledTokens ?? 0;
      expect((await reserve(purpose)).isGranted).toBe(true);
      expect(world.rows.rest?.scheduledTokens).toBeCloseTo(before - 1, 0);
    }
  });

  test("the token can be given back early in an hour, although the reserve is not free", async () => {
    await sendAll("manual");
    expect((await reserve("revoke")).isGranted).toBe(true);
  });

  test("the expected time is when there is room, if nothing else is sent", async () => {
    world.rows = { rest: restRow({ used: 1_000 }) };
    const { expectedAt } = refused(await reserve("manual"));
    const wait = (expectedAt?.getTime() ?? 0) - world.time;
    // 1,499 are free for the scheduled sync. The bucket holds 60, and 1,800 are released in an hour.
    expect(wait).toBeCloseTo(HOUR - (1_499 - 60) * 2 * SECOND, -1);

    await pass(wait - SECOND);
    expect((await reserve("manual")).isGranted).toBe(false);
    await pass(SECOND);
    expect((await reserve("manual")).isGranted).toBe(true);
  });

  test("a request that costs nothing needs no room", async () => {
    world.rows = { rest: restRow({ used: ALL }) };
    const free = granted(await reserve("probe", { cost: 0 }));
    await free.settle(answer());
    expect(used()).toBe(ALL);
  });

  test("a query that costs more than a bucket holds can be paid", async () => {
    world.rows = { graphql: restRow() };
    const expensive = { resource: "graphql", cost: 100 } as const;
    expect((await reserve("scheduled", expensive)).isGranted).toBe(true);
    expect(world.rows.graphql).toMatchObject({ used: 100, scheduledTokens: 0 });
  });

  test("REST and GraphQL have a budget each", async () => {
    world.rows = { rest: restRow({ used: ALL }) };
    expect((await reserve("manual")).isGranted).toBe(false);
    expect((await reserve("manual", { resource: "graphql" })).isGranted).toBe(true);
    expect(world.rows.graphql?.used).toBe(1);
  });
});

describe("the count of the hour", () => {
  test("the larger count is kept, with GitHub's limit and the end of its hour", async () => {
    const resetAt = NOW + 10 * MINUTE;
    await granted(await reserve("manual")).settle(answer(numbers(700, 12_500, resetAt)));
    expect(world.rows.rest).toMatchObject({ used: 700, limit: 12_500, resetAt });
    await granted(await reserve("manual")).settle(answer(numbers(3, 12_500, resetAt)));
    expect(used()).toBe(701);
  });

  test("GitHub's hour never makes ours longer, but its count is taken", async () => {
    world.rows = { rest: restRow({ resetAt: NOW + 10 * MINUTE }) };
    await granted(await reserve("manual")).settle(answer(numbers(700, LIMIT, NOW + 30 * MINUTE)));
    expect(world.rows.rest).toMatchObject({ used: 700, resetAt: NOW + 10 * MINUTE });
  });

  test.each([10, -10])("a clock that is %d minutes wrong keeps the cap", async (minutes) => {
    const resetAt = NOW + 50 * MINUTE;
    let sent = 0;
    const githubNow = () => world.time - minutes * MINUTE;
    const run = async (purpose: Purpose) => {
      for (;;) {
        const reservation = await reserve(purpose);
        if (!reservation.isGranted) return;
        const headers = new Headers({
          date: new Date(githubNow()).toUTCString(),
          "x-ratelimit-resource": "core",
          "x-ratelimit-limit": String(LIMIT),
          "x-ratelimit-used": String(++sent),
          "x-ratelimit-remaining": String(LIMIT - sent),
          "x-ratelimit-reset": String(resetAt / SECOND),
        });
        const read = readLimitNumbers(headers, "rest", world.time);
        await reservation.settle(answer({ numbers: read }));
      }
    };
    await run("manual");
    for (const left of [15, 9, 1]) {
      world.time = resetAt + (minutes - left) * MINUTE;
      await run("manual");
      await run("scheduled");
      expect(githubNow()).toBeLessThan(resetAt);
    }
    expect(sent).toBeLessThanOrEqual(ALL);
    expect(sent).toBeGreaterThan(ALL - 100);
  });

  test("a request without an answer stays counted, and one that did not leave does not", async () => {
    await granted(await reserve("manual")).settle(answer({ status: null }));
    expect(used()).toBe(1);
    await granted(await reserve("manual")).settle({ isSent: false });
    expect(used()).toBe(1);
  });

  test("a new hour starts at 0, and late answers of the old one do not count in it", async () => {
    world.rows = { rest: restRow({ used: 1_000, resetAt: NOW + SECOND }) };
    const free = granted(await reserve("scheduled"));
    const late = granted(await reserve("scheduled"));
    await pass(2 * SECOND);
    await granted(await reserve("scheduled")).settle(answer());
    expect(used()).toBe(1);

    await free.settle(answer({ status: 304 }));
    await late.settle(answer(numbers(1_002, LIMIT, NOW + SECOND)));
    expect(world.rows.rest).toMatchObject({ used: 1, resetAt: expect.any(Number) as number });
    expect(world.rows.rest?.resetAt).toBeGreaterThan(world.time);
  });

  test("a clock that was set back releases no token and makes no hour longer", async () => {
    world.rows = {
      rest: restRow({ scheduledTokens: 5, refilledAt: NOW + DAY, resetAt: NOW + DAY }),
    };
    await reserve("scheduled");
    expect(world.rows.rest).toMatchObject({ scheduledTokens: 4, resetAt: NOW + HOUR });
  });

  test("numbers that no column can hold do not stop the count", async () => {
    const huge = 999_999_999_999;
    await granted(await reserve("manual")).settle(answer(numbers(huge, huge)));
    expect(world.rows.rest).toMatchObject({ limit: 2 ** 31 - 1, used: 2 ** 31 - 1 });
  });
});

describe("after all data was deleted", () => {
  test("only the token is given back, and it is counted in memory", async () => {
    await granted(await reserve("manual")).settle(answer(numbers(300)));
    [world.rows, world.isDeleted] = [{}, true];
    world.generation = 2;

    expect(await reserve("scheduled")).toEqual({ isGranted: false, reason: "budget" });
    await granted(await reserve("revoke")).settle(answer({ status: 204 }));
    await granted(await reserve("probe", { cost: 0 })).settle(answer());
    expect(world.rows).toEqual({});

    world.isDeleted = false;
    await reserve("manual");
    expect(used()).toBe(302);
  });

  test("a limit that an older request meets leaves no event in the new data", async () => {
    const one = granted(await reserve("manual"));
    [world.rows, world.generation] = [{}, 2];
    await one.settle(secondary(NOW + MINUTE));
    expect(world.events).toEqual([]);
    expect(world.rows).toEqual({});
    expect(await reserve("manual")).toMatchObject({ reason: "rate_limit" });
  });

  test("an event belongs to the data that the request started with", async () => {
    const one = granted(await reserve("manual"));
    world.isDeletedNext = true;
    await one.settle(secondary(NOW + MINUTE));
    // The usage feature refuses it by this number.
    expect(world.events).toMatchObject([{ generation: 1 }]);
    expect(world.generation).toBe(2);
  });

  test("the pause goes on", async () => {
    const one = granted(await reserve("manual"));
    [world.rows, world.isDeleted] = [{}, true];
    await one.settle(secondary(NOW + MINUTE));
    expect(world.rows).toEqual({});
    expect(await reserve("revoke")).toMatchObject({ reason: "rate_limit" });
  });
});

describe("the database is out", () => {
  test("no request may leave", async () => {
    world.storeFails = true;
    await expect(reserve("manual")).rejects.toThrow("the database is out");
    world.storeFails = false;
    expect((await reserve("manual")).isGranted).toBe(true);
  });

  test("the answer still counts, and the pause is stored later", async () => {
    const [one, two] = [granted(await reserve("manual")), granted(await reserve("manual"))];
    world.storeFails = true;
    await expect(one.settle(answer())).resolves.toBeUndefined();
    await two.settle(secondary(NOW + 10 * MINUTE));
    expect(world.lines.join()).toContain("What a request to GitHub has cost is not stored");
    expect(world.rows.rest?.blockedUntil).toBe(0);
    expect(await reserve("manual")).toMatchObject({ reason: "rate_limit" });

    world.storeFails = false;
    await pass(MINUTE);
    expect(world.rows.rest?.blockedUntil).toBe(NOW + 10 * MINUTE);
    expect(used()).toBe(2);
  });

  test.each([
    ["the row", true, false],
    ["the event", false, true],
    ["both", true, true],
  ])("the pause and its event are stored once each (%s is late)", async (_name, row, event) => {
    const one = granted(await reserve("manual"));
    [world.storeFails, world.recordFails] = [row, event];
    await one.settle(secondary(NOW + 10 * MINUTE));
    await pass(5 * SECOND);
    world.storeFails = false;
    await pass(MINUTE);
    world.recordFails = false;
    await pass(2 * MINUTE);
    expect(world.events).toHaveLength(1);
    expect(world.rows.rest).toMatchObject({ used: 1, blockedUntil: NOW + 10 * MINUTE });
  });

  test("a pause that is stored late has the end that it has now", async () => {
    const one = granted(await reserve("manual"));
    world.storeFails = true;
    await one.settle(secondary(NOW + 10 * MINUTE));
    world.time -= 3 * HOUR;
    world.storeFails = false;
    // The next try is after a second, and only then is the clock seen.
    const until = world.time + SECOND + 10 * MINUTE;
    await pass(MINUTE);
    expect(world.rows.rest?.blockedUntil).toBe(until);
  });

  test("a pause that is over before it is stored does not start again", async () => {
    const one = granted(await reserve("manual"));
    world.storeFails = true;
    await one.settle(secondary(NOW + SECOND));
    await pass(5 * SECOND);
    world.storeFails = false;
    await pass(MINUTE);
    expect(world.events).toHaveLength(1);
    world.budget = newBudget();
    expect((await reserve("manual")).isGranted).toBe(true);
  });

  test("after a deletion, the event is not tried again", async () => {
    const one = granted(await reserve("manual"));
    world.recordFails = true;
    await one.settle(secondary(NOW + 10 * MINUTE));
    await flush();
    [world.rows, world.generation, world.recordFails] = [{}, 2, false];
    await pass(5 * MINUTE);
    expect(world.events).toEqual([]);
    expect(world.rows).toEqual({});
  });
});
