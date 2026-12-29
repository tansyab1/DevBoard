import { generateKeyPairSync } from "node:crypto";
import { inspect } from "node:util";
import { beforeEach, describe, expect, test } from "vitest";
import { z } from "zod";
import type { Database } from "@/platform/db";
import type { OutboundFetch } from "@/platform/http/outbound";
import { createLogger } from "@/platform/logging";
import {
  clock,
  HOUR,
  MINUTE,
  NOW,
  reserve,
  resetWorld,
  SECOND,
  world,
} from "@/tests/unit/support/budget-world";
import { createGateway } from "./gateway";
import { createInstallationTokens, TokenError } from "./tokens";

const API = "https://api.github.test";
const MARKER = "marker-private-text";
const { privateKey } = generateKeyPairSync("rsa", { modulusLength: 2_048 });
const database = {
  select: () => ({ from: () => Promise.resolve([{ id: 1, status: "connected" }]) }),
} as unknown as Database;

/** GitHub's answer to each request for a token, and how long it takes. */
let respond: () => Response;
let delay: number;
let requests: number;

const fetch: OutboundFetch = () => {
  requests++;
  world.time += delay;
  return Promise.resolve(respond());
};
const newTokens = () =>
  createInstallationTokens({
    config: { githubAppId: 1, githubApiUrl: API },
    appKey: privateKey,
    database,
    fetch,
    now: clock.now,
  });

/** With the real tokens and the real budget. */
function ask() {
  const nothing = () => Promise.resolve();
  const gateway = createGateway(
    {
      config: { githubApiUrl: API },
      fetch,
      tokens: newTokens(),
      database,
      clock,
      random: () => 0,
      log: createLogger(() => {}),
      onResume: () => {},
    },
    {
      createPauseRecorder: () => ({ started: nothing, becamePartial: nothing, ended: nothing }),
      createProbe: () => ({
        apps: () => Promise.resolve([]),
        ask: () => Promise.resolve(true),
        askRateLimit: () => Promise.resolve(true),
      }),
      createBudget: () => world.budget,
      createBreaker: () => ({ admit: () => true, test: () => Promise.resolve("closed") }),
    },
  );
  return gateway
    .rest({
      route: "GET /repos/{owner}/{repo}",
      repository: { owner: "demo-owner", name: "a-name" },
      purpose: "scheduled",
      schema: z.unknown(),
    })
    .then(
      () => undefined,
      (error: unknown) => error,
    );
}
const answer = (status: number, headers: Record<string, string> = {}, message = MARKER) => {
  respond = () => Response.json({ message, token: MARKER }, { status, headers });
};
/** GitHub's clock is 10 minutes behind. */
const usedUp = {
  date: new Date(NOW - 10 * MINUTE).toUTCString(),
  "x-ratelimit-resource": "core",
  "x-ratelimit-limit": "60",
  "x-ratelimit-used": "60",
  "x-ratelimit-remaining": "0",
  "x-ratelimit-reset": String((NOW + 20 * MINUTE) / SECOND),
};

beforeEach(() => {
  resetWorld();
  [delay, requests] = [0, 0];
});

describe("a limit that a request for a token meets", () => {
  test.each([
    ["retry-after, 429", 429, { "retry-after": "120" }, MARKER, "secondary", 120 * SECOND],
    ["retry-after, 403", 403, { "retry-after": "120" }, MARKER, "secondary", 120 * SECOND],
    ["primary, 403", 403, usedUp, MARKER, "primary", 30 * MINUTE],
    ["primary, 429", 429, usedUp, MARKER, "primary", 30 * MINUTE],
    ["429 alone", 429, {}, MARKER, "secondary", MINUTE],
    ["only named", 403, {}, "You have exceeded a secondary rate limit", "secondary", MINUTE],
  ] as const)("%s: a pause as long as GitHub says", async (_n, status, headers, text, kind, ms) => {
    answer(status, headers, text);

    const error = await ask();

    expect(error).toMatchObject({ code: "rate_limited", status, isAppFailure: false });
    const until = NOW + ms;
    // The numbers are those of the App: only the pause reaches the row of the installation.
    expect(world.rows.rest).toMatchObject({ limit: 5_000, used: 0, blockedUntil: until });
    expect(world.rows.rest?.resetAt).toBe(NOW + HOUR);
    expect(world.events).toMatchObject([{ event: { fields: { resource: "rest", kind } } }]);
    const refusal = { isGranted: false, reason: "rate_limit", expectedAt: new Date(until) };
    expect(await reserve("probe")).toEqual(refusal);
    expect(await ask()).toMatchObject({ code: "rate_limited", expectedAt: new Date(until) });
    expect(requests).toBe(1);
  });

  test("the time runs from the answer, not from the request", async () => {
    delay = 10 * SECOND;
    answer(429, { "retry-after": "120" });
    await ask();
    expect(world.rows.rest?.blockedUntil).toBe(NOW + 130 * SECOND);
  });

  test.each([401, 403, 404])("a %i without a sign of a limit is a refusal", async (status) => {
    answer(status);
    const error = await ask();
    expect(error).toBeInstanceOf(TokenError);
    expect(error).toMatchObject({ code: "refused", status, hit: undefined });
    expect(world.rows).toEqual({});
    expect(world.events).toEqual([]);
  });

  test("a body that is no JSON changes nothing", async () => {
    respond = () => new Response("<html>", { status: 403, headers: { "retry-after": "5" } });
    expect(await ask()).toMatchObject({ code: "rate_limited", expectedAt: new Date(NOW + 5_000) });
  });

  test("the error holds only the kind and the time", async () => {
    answer(403, { ...usedUp, "x-other": MARKER }, `API rate limit exceeded for ${MARKER}`);
    const error: unknown = await newTokens()
      .get()
      .catch((reason: unknown) => reason);
    expect(error).toBeInstanceOf(TokenError);
    expect((error as TokenError).hit).toEqual({ kind: "primary", retryAt: NOW + 30 * MINUTE });
    expect(inspect(error, { depth: null, showHidden: true })).not.toContain(MARKER);
  });
});
