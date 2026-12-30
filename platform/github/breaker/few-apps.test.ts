import { beforeEach, describe, expect, test, vi } from "vitest";
import { z } from "zod";
import type { Database } from "@/platform/db";
import { createLogger } from "@/platform/logging";
import type { Breaker, GithubRequest, ProbeApp } from "../gateway";
import { createBreaker } from ".";

/** R-032 rule 3, with the decision H of 2026-12-29: what decides if hardly another app can be asked. */

const NOW = Date.parse("2026-12-29T12:00:00Z");
const PAUSE_MS = 30_000;

let apps: readonly ProbeApp[];
/** The apps, and `rate_limit`, whose requests GitHub answers. */
let answering: readonly string[];
let asked: string[];
let kinds: unknown[];
let endWait: () => void;

beforeEach(() => {
  [answering, asked, kinds] = [[], [], []];
});

const appOf = (name: string, consecutiveFailures = 0): ProbeApp => ({
  appId: `id-${name}`,
  owner: "octo",
  name,
  visibility: "visible",
  lastSyncedAt: new Date(NOW),
  consecutiveFailures,
});
const ask = (name: string) => {
  asked.push(name);
  return Promise.resolve(answering.includes(name));
};
const breaker = (): Breaker =>
  createBreaker({
    database: {} as Database,
    clock: {
      now: () => NOW,
      wait: (ms) =>
        new Promise((resolve) => {
          if (ms === PAUSE_MS) endWait = resolve;
        }),
    },
    random: () => 0,
    log: createLogger(() => {}),
    onResume: () => {},
    pauses: {
      started: (kind) => Promise.resolve(void kinds.push(kind)),
      becamePartial: () => Promise.resolve(void kinds.push("became partial")),
      ended: () => Promise.resolve(void kinds.push("ended")),
    },
    probe: {
      apps: () => Promise.resolve(apps),
      ask: (_request, repository) => ask(String(repository?.name)),
      askRateLimit: () => ask("rate_limit"),
    },
  });

const fail = (target: Breaker, name: string) => {
  const request: GithubRequest = {
    route: "GET /repos/{owner}/{repo}/issues",
    repository: appOf(name),
    purpose: "scheduled",
    schema: z.unknown(),
  };
  return target.test({ request, failedAt: NOW });
};
/** The state after the next test of an open breaker. */
async function nextTest(): Promise<readonly string[]> {
  asked = [];
  endWait();
  await vi.waitFor(() => expect(asked).toContain("rate_limit"));
  await new Promise<void>((resolve) => setImmediate(resolve));
  return asked;
}

describe("two healthy apps, of which one fails", () => {
  beforeEach(() => {
    apps = [appOf("a"), appOf("b")];
  });

  test("no pause if the other gives no answer and rate_limit does", async () => {
    answering = ["rate_limit"];
    await expect(fail(breaker(), "a")).resolves.toBe("closed");
    expect(asked).toEqual(["b", "rate_limit"]);
    expect(kinds).toEqual([]);
  });

  test("a pause if rate_limit gives no answer either", async () => {
    await expect(fail(breaker(), "a")).resolves.toBe("open");
    await vi.waitFor(() => expect(kinds).toEqual(["outage"]));
    expect(asked).toEqual(["b", "rate_limit"]);
  });

  test("that pause ends as soon as rate_limit answers", async () => {
    await fail(breaker(), "a");
    answering = ["rate_limit"];
    expect((await nextTest()).toSorted()).toEqual(["a", "b", "rate_limit"]);
    expect(kinds).toEqual(["outage", "ended"]);
  });

  test("both fail together: nobody is left to ask, and rate_limit decides", async () => {
    answering = ["rate_limit"];
    const target = breaker();
    await expect(Promise.all([fail(target, "a"), fail(target, "b")])).resolves.toEqual([
      "closed",
      "closed",
    ]);
    expect(asked).toEqual(["rate_limit"]);
    expect(kinds).toEqual([]);
  });
});

describe("two healthy apps beside one that is failing already", () => {
  beforeEach(() => {
    apps = [appOf("a", 1), appOf("b"), appOf("c")];
  });

  test.each([
    ["the one that is failing", ["a"]],
    ["a healthy one", ["b"]],
    ["all of them together", ["a", "b", "c"]],
  ])("no pause if nobody but rate_limit answers (%s)", async (_name, names) => {
    answering = ["rate_limit"];
    const target = breaker();
    const results = await Promise.all(names.map((name) => fail(target, name)));
    expect(new Set(results)).toEqual(new Set(["closed"]));
    expect(asked.at(-1)).toBe("rate_limit");
    expect(kinds).toEqual([]);
  });

  test("a pause if rate_limit gives no answer either, and it ends as soon as rate_limit answers", async () => {
    await expect(fail(breaker(), "a")).resolves.toBe("open");
    await vi.waitFor(() => expect(kinds).toEqual(["outage"]));
    answering = ["rate_limit"];
    expect((await nextTest()).toSorted()).toEqual(["b", "c", "rate_limit"]);
    expect(kinds).toEqual(["outage", "ended"]);
  });
});

describe("three healthy apps stay as they were", () => {
  beforeEach(() => {
    apps = [appOf("a"), appOf("b"), appOf("c")];
    answering = ["rate_limit"];
  });

  test.each([
    ["one fails", ["a"]],
    ["two fail together", ["a", "b"]],
    ["all fail together, as the apps of one tick do", ["a", "b", "c"]],
  ])("a pause for one kind of request (%s)", async (_name, names) => {
    const target = breaker();
    const results = await Promise.all(names.map((name) => fail(target, name)));
    expect(new Set(results)).toEqual(new Set(["open"]));
    await vi.waitFor(() => expect(kinds).toEqual(["outage_partial"]));

    await nextTest();
    expect(kinds).toEqual(["outage_partial"]);
  });
});
