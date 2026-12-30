import { execFile } from "node:child_process";
import { readFileSync } from "node:fs";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { promisify } from "node:util";
import { describe, expect, onTestFinished, test } from "vitest";
import { parse } from "yaml";
import { expectContractResponse, type ExpectedAnswer } from "../helpers/contract";

const ROOT = join(import.meta.dirname, "..", "..");
const CONTRACT = join(ROOT, "specs/api/openapi.yaml");
const TYPES = "platform/http/api-types.gen.ts";
/** The generator is its own process, which takes longer than Vitest's 5 seconds on a busy machine. */
const PROCESS_TIMEOUT = 60_000;

const run = promisify(execFile);

/** What `pnpm api:types:check` runs, for any contract file. */
const checkTypes = (contract: string) =>
  run("node_modules/.bin/openapi-typescript", [contract, "-o", TYPES, "--check"], { cwd: ROOT });

const JSON_TYPE = "application/json";
const PROBLEM_TYPE = "application/problem+json";
const META = { serverTime: "2026-12-24T10:00:00Z" };
const PAGE_META = { ...META, nextCursor: null, total: 1 };

const answer = (status: number, type: string, body: unknown, headers: HeadersInit = {}) =>
  new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": type, ...Object.fromEntries(new Headers(headers)) },
  });

const buildApp = (overrides: Record<string, unknown> = {}) => ({
  id: "app_1",
  owner: "octocat",
  name: "hello-world",
  description: null,
  topics: ["demo"],
  isPrivate: false,
  visibility: "visible",
  status: "building",
  statusSource: "derived",
  attention: { score: 0, needsAttention: false, reason: null, oldestWaitingSince: null },
  latestRelease: null,
  openIssues: 0,
  pullRequestsAwaitingReview: 0,
  unansweredIssues: 0,
  lastCommitAt: "2026-12-24T09:00:00Z",
  links: [{ type: "github", label: "GitHub", url: "https://github.com/octocat/hello-world" }],
  freshness: { state: "fresh", lastSyncedAt: "2026-12-24T09:59:00Z", errorCode: null },
  ...overrides,
});

const buildProblem = (status: number, code: string, overrides: Record<string, unknown> = {}) => ({
  type: "about:blank",
  title: "Problem",
  status,
  code,
  requestId: "6f1c1f0e-3f5b-4c39-9d3e-0a4f7c1d2b3a",
  ...overrides,
});

const LIST_APPS: ExpectedAnswer = { method: "GET", path: "/api/v1/apps", status: 200 };
const PURGE: ExpectedAnswer = { method: "POST", path: "/api/v1/apps/app_1/purge", status: 204 };
const SIGN_OUT: ExpectedAnswer = { method: "DELETE", path: "/api/v1/session", status: 204 };
const START_SIGN_IN: ExpectedAnswer = { method: "GET", path: "/auth/github/start", status: 303 };

const appList = (overrides?: Record<string, unknown>) =>
  answer(200, JSON_TYPE, { data: [buildApp(overrides)], meta: PAGE_META });

describe("pnpm api:types:check", () => {
  test("the generated types are up to date", { timeout: PROCESS_TIMEOUT }, async () => {
    await expect(checkTypes(CONTRACT)).resolves.toBeDefined();
  });

  test("the check fails when the contract changes", { timeout: PROCESS_TIMEOUT }, async () => {
    const folder = await mkdtemp(join(tmpdir(), "contract-"));
    onTestFinished(() => rm(folder, { recursive: true }));
    const contract = await readFile(CONTRACT, "utf8");
    const changed = contract.replaceAll("needsAttention", "wantsAttention");
    expect(changed).not.toBe(contract);
    const copy = join(folder, "openapi.yaml");
    await writeFile(copy, changed);

    await expect(checkTypes(copy)).rejects.toMatchObject({
      code: 1,
      stderr: expect.stringContaining("Generated types are not up-to-date!") as string,
    });
  });
});

describe("the helper accepts an answer that matches the contract", () => {
  test.each<[name: string, response: Response, expected: ExpectedAnswer]>([
    ["a list with its page data", appList(), LIST_APPS],
    ["a path with a query", appList(), { ...LIST_APPS, path: "/api/v1/apps?limit=1&cursor=a/b" }],
    ["a full URL", appList(), { ...LIST_APPS, path: "http://127.0.0.1:3000/api/v1/apps" }],
    ["a method in lower case", appList(), { ...LIST_APPS, method: "get" }],
    [
      "a path parameter",
      answer(200, JSON_TYPE, { data: buildApp(), meta: META }),
      { method: "PATCH", path: "/api/v1/apps/app_1", status: 200 },
    ],
    [
      "a path template",
      answer(200, JSON_TYPE, { data: buildApp(), meta: META }),
      { method: "PATCH", path: "/api/v1/apps/{appId}", status: 200 },
    ],
    [
      "problem details",
      answer(401, PROBLEM_TYPE, buildProblem(401, "unauthenticated")),
      { ...LIST_APPS, status: 401 },
    ],
    [
      "a content type with a parameter and capitals",
      answer(401, "Application/Problem+JSON; charset=utf-8", buildProblem(401, "unauthenticated")),
      { ...LIST_APPS, status: 401 },
    ],
    [
      "a required header with a number",
      answer(429, PROBLEM_TYPE, buildProblem(429, "rate_limited"), { "Retry-After": "30" }),
      { ...LIST_APPS, status: 429 },
    ],
    ["an answer without a body", new Response(null, { status: 204 }), PURGE],
    [
      "an optional header with the declared value",
      new Response(null, { status: 204, headers: { "Clear-Site-Data": '"cache"' } }),
      SIGN_OUT,
    ],
    [
      "a redirect",
      new Response(null, { status: 303, headers: { Location: "https://github.com/login" } }),
      START_SIGN_IN,
    ],
    [
      "a health answer, which has no envelope",
      answer(200, JSON_TYPE, { status: "ok" }),
      { method: "GET", path: "/healthz", status: 200 },
    ],
  ])("%s", async (_name, response, expected) => {
    await expect(expectContractResponse(response, expected)).resolves.toBeUndefined();
  });

  test("the caller can still read the body", async () => {
    const response = appList();
    await expectContractResponse(response, LIST_APPS);
    await expect(response.json()).resolves.toHaveProperty("data.0.name", "hello-world");
  });
});

describe("the helper rejects an unknown field and a wrong status", () => {
  test.each<[name: string, response: Response, expected: ExpectedAnswer, message: string]>([
    ["an unknown field", appList({ stars: 1 }), LIST_APPS, 'body /data/0: unknown field "stars"'],
    [
      "an unknown field beside data and meta",
      answer(200, JSON_TYPE, { data: [], meta: PAGE_META, debug: true }),
      LIST_APPS,
      'body: unknown field "debug"',
    ],
    [
      "an unknown field in problem details",
      answer(500, PROBLEM_TYPE, buildProblem(500, "internal_error", { stack: "at main" })),
      { ...LIST_APPS, status: 500 },
      'body: unknown field "stack"',
    ],
    [
      "a status that the test does not expect, although it is declared",
      answer(500, PROBLEM_TYPE, buildProblem(500, "internal_error")),
      LIST_APPS,
      "status: expected 200, got 500",
    ],
    [
      "a status that is not declared",
      answer(201, JSON_TYPE, { data: [], meta: PAGE_META }),
      { ...LIST_APPS, status: 201 },
      "status: 201 is not declared; declared are 200, 401, 421, 422, 429, 500",
    ],
  ])("%s", async (_name, response, expected, message) => {
    await expect(expectContractResponse(response, expected)).rejects.toThrow(message);
  });
});

describe("the helper rejects a request that is not in the contract", () => {
  test.each([
    ["GET", "/api/v1/nothing", "GET /api/v1/nothing: the path is not in the contract"],
    ["GET", "/api/v1/apps/", "GET /api/v1/apps/: the path is not in the contract"],
    ["POST", "/api/v1/apps//purge", "POST /api/v1/apps//purge: the path is not in the contract"],
    ["GET", "/api/v1/apps/a/b/c", "GET /api/v1/apps/a/b/c: the path is not in the contract"],
    ["PUT", "/api/v1/apps", "PUT /api/v1/apps: the method is not in the contract; declared is GET"],
    // Other fields of a path item, and what every JavaScript object has, are no methods.
    ["constructor", "/api/v1/apps", "the method is not in the contract"],
  ])("%s %s", async (method, path, message) => {
    const expected = { method, path, status: 200 };
    await expect(expectContractResponse(appList(), expected)).rejects.toThrow(message);
  });
});

describe("the helper rejects a wrong body, content type or header", () => {
  test.each<[name: string, response: Response, expected: ExpectedAnswer, message: string]>([
    [
      "a success without meta",
      answer(200, JSON_TYPE, { data: [] }),
      LIST_APPS,
      "body: must have required property 'meta'",
    ],
    [
      "a value outside its list",
      appList({ status: "paused" }),
      LIST_APPS,
      "body /data/0/status: must be one of idea, building, released, maintained, archived",
    ],
    [
      "a time that is not ISO 8601",
      appList({ lastCommitAt: "yesterday" }),
      LIST_APPS,
      'body /data/0/lastCommitAt: must match format "date-time"',
    ],
    [
      "problem details sent as plain JSON",
      answer(401, JSON_TYPE, buildProblem(401, "unauthenticated")),
      { ...LIST_APPS, status: 401 },
      "content-type: expected application/problem+json, got application/json",
    ],
    [
      "a body without a content type",
      new Response(new TextEncoder().encode("{}"), { status: 200 }),
      LIST_APPS,
      "content-type: expected application/json, got none",
    ],
    [
      "problem details whose status is not the status of the answer",
      answer(401, PROBLEM_TYPE, buildProblem(403, "unauthenticated")),
      { ...LIST_APPS, status: 401 },
      "body /status: must be 401, the status of the answer",
    ],
    [
      "a body that is not JSON",
      new Response("<html>", { status: 200, headers: { "content-type": JSON_TYPE } }),
      LIST_APPS,
      "body: is not JSON",
    ],
    [
      "a missing body",
      new Response(null, { status: 200, headers: { "content-type": JSON_TYPE } }),
      LIST_APPS,
      "body: is empty",
    ],
    [
      "a body where none is declared",
      new Response("moved", { status: 303, headers: { Location: "/" } }),
      START_SIGN_IN,
      "body: must be empty",
    ],
    [
      "a missing header",
      new Response(null, { status: 303 }),
      START_SIGN_IN,
      "header Location: is missing",
    ],
    [
      "a header that is not a number",
      answer(429, PROBLEM_TYPE, buildProblem(429, "rate_limited"), { "Retry-After": "soon" }),
      { ...LIST_APPS, status: 429 },
      "header Retry-After: must be integer",
    ],
    [
      "a header below its minimum",
      answer(429, PROBLEM_TYPE, buildProblem(429, "rate_limited"), { "Retry-After": "0" }),
      { ...LIST_APPS, status: 429 },
      "header Retry-After: must be >= 1",
    ],
    [
      "an optional header with another value",
      new Response(null, { status: 204, headers: { "Clear-Site-Data": '"cookies"' } }),
      SIGN_OUT,
      'header Clear-Site-Data: must be "cache"',
    ],
  ])("%s", async (_name, response, expected, message) => {
    await expect(expectContractResponse(response, expected)).rejects.toThrow(message);
  });

  test("the message names the operation and lists every problem once", async () => {
    const response = appList({ stars: 1, openIssues: -1 });
    const failure = expectContractResponse(response, {
      ...LIST_APPS,
      path: "/api/v1/apps?limit=1",
    });
    await expect(failure).rejects.toThrow(
      new Error(
        [
          "GET /api/v1/apps answered 200, which breaks specs/api/openapi.yaml:",
          '- body /data/0: unknown field "stars"',
          "- body /data/0/openIssues: must be >= 0",
        ].join("\n"),
      ),
    );
  });
});

const { paths } = parse(readFileSync(CONTRACT, "utf8")) as {
  paths: Record<string, Record<string, { responses: Record<string, unknown> }>>;
};
const DECLARED_ANSWERS = Object.entries(paths).flatMap(([path, operations]) =>
  Object.entries(operations).flatMap(([method, { responses }]) =>
    Object.keys(responses).map((status) => ({ method, path, status: Number(status) })),
  ),
);

test("the helper can check every declared answer", async () => {
  expect(DECLARED_ANSWERS.length).toBeGreaterThan(0);
  for (const expected of DECLARED_ANSWERS) {
    // 204 cannot have a body, so it gets a wrong header value instead.
    const response =
      expected.status === 204
        ? new Response(null, { status: 204, headers: { "Clear-Site-Data": "*" } })
        : answer(expected.status, "text/plain", "not declared");
    const outcome = await expectContractResponse(response, expected).catch(String);
    const isPlain204 = expected.status === 204 && !expected.path.startsWith("/api/v1/session");
    expect(outcome, `${expected.method} ${expected.path} ${expected.status}`).toEqual(
      isPlain204 ? undefined : expect.stringContaining("which breaks specs/api/openapi.yaml"),
    );
  }
});

/** Places of the object schemas that allow unknown fields. */
function openObjects(node: unknown, place: string): string[] {
  if (typeof node !== "object" || node === null) return [];
  const { type, additionalProperties } = node as Record<string, unknown>;
  const isObject = [type].flat().includes("object");
  const nested = Object.entries(node).flatMap(([key, value]) =>
    openObjects(value, `${place}/${key}`),
  );
  return isObject && additionalProperties !== false ? [place, ...nested] : nested;
}

test("only the webhook of GitHub may have unknown fields, so the helper finds all others", () => {
  expect(openObjects(parse(readFileSync(CONTRACT, "utf8")), "")).toEqual([
    "/paths//api/webhooks/github/post/requestBody/content/application/json/schema",
  ]);
});
