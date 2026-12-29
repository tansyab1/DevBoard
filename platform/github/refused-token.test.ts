import { generateKeyPairSync } from "node:crypto";
import { beforeEach, expect, test } from "vitest";
import { z } from "zod";
import type { Database } from "@/platform/db";
import type { OutboundFetch } from "@/platform/http/outbound";
import { createLogger } from "@/platform/logging";
import { createGateway } from "./gateway";
import { createInstallationTokens, READ_PERMISSIONS } from "./tokens";

const API = "https://api.github.test";
const { privateKey } = generateKeyPairSync("rsa", { modulusLength: 2_048 });

/** Tokens that GitHub accepts. */
let valid: ReadonlySet<string>;
let given: number;
/** The token of each read. */
let used: string[];

const answer = (status: number, body: unknown) => Response.json(body, { status });
const github: OutboundFetch = (url, init) => {
  if (String(url).endsWith("/access_tokens")) {
    const expiresAt = new Date(Date.now() + 3_600_000).toISOString();
    const token = `token-${++given}`;
    return Promise.resolve(
      answer(201, { token, expires_at: expiresAt, permissions: READ_PERMISSIONS }),
    );
  }
  const token = (new Headers(init?.headers).get("authorization") ?? "").split(" ")[1] ?? "";
  used.push(token);
  return Promise.resolve(answer(valid.has(token) ? 200 : 401, {}));
};
const database = {
  select: () => ({ from: () => Promise.resolve([{ id: 1, status: "connected" }]) }),
} as unknown as Database;

function gateway() {
  const tokens = createInstallationTokens({
    config: { githubAppId: 1, githubApiUrl: API },
    appKey: privateKey,
    database,
    fetch: github,
  });
  const options = {
    config: { githubApiUrl: API },
    fetch: github,
    tokens,
    database,
    clock: { now: Date.now, wait: () => Promise.resolve() },
    random: () => 0,
    log: createLogger(() => {}),
    onResume: () => {},
  };
  const nothing = () => Promise.resolve();
  return createGateway(options, {
    createPauseRecorder: () => ({ started: nothing, becamePartial: nothing, ended: nothing }),
    createProbe: () => ({
      apps: () => Promise.resolve([]),
      ask: () => Promise.resolve(true),
      askRateLimit: () => Promise.resolve(true),
    }),
    createBudget: () => ({
      reserve: () => Promise.resolve({ isGranted: true, settle: nothing }),
    }),
    createBreaker: () => ({ admit: () => true, test: () => Promise.resolve("closed") }),
  });
}
const REQUEST = {
  route: "GET /repos/{owner}/{repo}",
  repository: { owner: "demo-owner", name: "a-name" },
  purpose: "scheduled",
  schema: z.unknown(),
} as const;

beforeEach(() => {
  [valid, given, used] = [new Set(), 0, []];
});

test("the request after a refused token has a new one", async () => {
  valid = new Set(["token-2"]);
  const one = gateway();
  await expect(one.rest(REQUEST)).rejects.toMatchObject({
    code: "token_refused",
    isAppFailure: false,
  });
  await expect(one.rest(REQUEST)).resolves.toMatchObject({ isChanged: true });
  await one.rest(REQUEST);
  expect(used).toEqual(["token-1", "token-2", "token-2"]);
  expect(given).toBe(2);
});

test("if GitHub refuses each new token, a request asks for one and is not repeated", async () => {
  const one = gateway();
  for (let count = 1; count <= 3; count++) {
    await expect(one.rest(REQUEST)).rejects.toMatchObject({ code: "token_refused" });
    expect(used).toHaveLength(count);
    expect(given).toBe(count);
  }
});
