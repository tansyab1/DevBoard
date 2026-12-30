import { inspect } from "node:util";
import { afterEach, beforeEach, describe, expect, test } from "vitest";
import type { Database } from "@/platform/db";
import { createOutboundFetch, type OutboundFetch } from "@/platform/http/outbound";
import { createLogger } from "@/platform/logging";
import { startFakeGithub, type FakeGithub } from "@/tools/fake-github/server";
import {
  createGateway,
  GatewayError,
  type GithubGateway,
  type Outcome,
  type RequestInfo,
} from "../gateway";
import { createPauseRecorder, createProbe } from "../probe";
import { readActivity, readFirstSync } from ".";
import { readDefaultBranch } from "./repository";

const NOW = Date.parse("2026-12-29T12:00:00Z");
const MARKER = "marker-private-text";
const OPENED = "2026-12-01T10:00:00Z";
const OWNER = "demo-owner";

let fake: FakeGithub;
let gateway: GithubGateway;
let lines: string[];
let reserved: RequestInfo[];
let outcomes: Outcome[];
let waits: number[];
/** What was sent to GraphQL. */
let bodies: { query: string; operationName: string; variables: Record<string, unknown> }[];
type Effect = Parameters<FakeGithub["control"]["addFault"]>[0]["effect"];
/** Faults for one operation. The fake counts requests of a kind, and all of these are of one kind. */
let faults: { operationName: string; effect: Effect; skip: number; times: number }[];
let repositoryId: number;
let target: Parameters<typeof readFirstSync>[1];

beforeEach(async () => {
  // DevBoard takes links to GitHub's own host only, so the fake must write that one.
  fake = await startFakeGithub({ webUrl: "https://github.com" });
  const token = fake.installationToken();
  [lines, reserved, outcomes, bodies, faults, waits] = [[], [], [], [], [], []];
  const outbound = createOutboundFetch({
    environment: "test",
    githubApiUrl: fake.urls.api,
    githubWebUrl: fake.urls.web,
  });
  const fetch: OutboundFetch = (url, init) => {
    if (typeof init?.body === "string") {
      const body = JSON.parse(init.body) as (typeof bodies)[0];
      bodies.push(body);
      const due = faults.find((fault) => {
        if (fault.operationName !== body.operationName || fault.times === 0) return false;
        if (fault.skip === 0) return true;
        fault.skip -= 1;
        return false;
      });
      if (due) {
        due.times -= 1;
        fake.control.addFault({ match: { kind: "graphql" }, effect: due.effect, times: 1 });
      }
    }
    return outbound(url, init);
  };
  gateway = createGateway(
    {
      config: { githubApiUrl: fake.urls.api },
      fetch,
      tokens: { get: () => Promise.resolve(token), drop: () => Promise.resolve([]) },
      database: {} as Database,
      clock: { now: () => NOW, wait: (ms) => Promise.resolve(void waits.push(ms)) },
      random: () => 0.5,
      log: createLogger((line) => lines.push(line)),
      onResume: () => {},
    },
    {
      createPauseRecorder,
      createProbe,
      createBudget: () => ({
        reserve: (info) => {
          reserved.push(info);
          const settle = (outcome: Outcome) => Promise.resolve(void outcomes.push(outcome));
          return Promise.resolve({ isGranted: true, settle });
        },
      }),
      createBreaker: () => ({ admit: () => true, test: () => Promise.resolve("closed") }),
    },
  );
  const { repositories, accounts } = fake.control.state();
  const [first] = repositories;
  const owner = accounts.find(({ login }) => login === OWNER);
  if (!first || !owner) throw new Error("The fake has no repository or no owner");
  repositoryId = first.id;
  target = {
    repository: { owner: OWNER, name: first.name },
    repositoryId,
    owner: { id: owner.id, login: OWNER },
    purpose: "import",
  };
});
afterEach(() => fake.close());

const failureOf = async (read: Promise<unknown>): Promise<GatewayError> => {
  const error: unknown = await read.then(
    () => undefined,
    (reason: unknown) => reason,
  );
  if (!(error instanceof GatewayError)) throw new Error(`No GatewayError: ${inspect(error)}`);
  return error;
};
const operations = () => bodies.map(({ operationName }) => operationName);
const failAt = (operationName: string, effect: Effect, { skip = 0, times = 1 } = {}) =>
  faults.push({ operationName, effect, skip, times });

/** The first one is the newest, so their order is not that of their numbers. */
const many = (count: number, kind: "issue" | "pull") =>
  Array.from({ length: count }, (_, index) => ({
    ...{ kind, title: `${kind} ${index}` },
    createdAt: new Date(Date.parse(OPENED) - index * 60_000).toISOString(),
  }));
type Items = NonNullable<Parameters<FakeGithub["control"]["putContent"]>[0]["items"]>;
const put = (...items: Items) => {
  fake.control.putContent({
    repository: repositoryId,
    items: items.map((item) => ({ createdAt: OPENED, ...item })),
    files: { "ROADMAP.md": "# Plan", "package.json": "{}" },
    commits: 3,
  });
  fake.control.updateRepository({ id: repositoryId, pushedAt: OPENED });
};
const comments = (count: number, author = "somebody") =>
  Array.from({ length: count }, () => ({ author, at: OPENED }));

const read = () => readFirstSync(gateway, target);
/** What the reads give that this one stands for. */
const inParts = async () => ({
  branch: await readDefaultBranch(gateway, target),
  items: await readActivity(gateway, { ...target, changedSince: null }),
});
const PARTS = ["DefaultBranch", "Issues", "PullRequests"];

test("one request gives the same as the three reads", async () => {
  put(
    { title: "Bug", comments: [{ author: OWNER, at: OPENED }] },
    { kind: "pull", title: "Draft", draft: true },
    { title: "Done", state: "closed" },
  );
  const parts = await inParts();
  expect(parts.items).toHaveLength(2);
  expect(parts.branch).toMatchObject({ commits: 3, openIssues: 1 });
  bodies.length = 0;

  expect(await read()).toEqual(parts);
  expect(operations()).toEqual(["FirstSync"]);
});

test("an empty repository has no commit and no items", async () => {
  const { branch, items } = await read();
  expect(branch).toMatchObject({ lastCommit: null, commits: 0, openIssues: 0 });
  expect(items).toEqual([]);
});

test("the next pages and comments are read as always, and no item twice or not at all", async () => {
  const long = { title: "Long", comments: comments(30) };
  put(...many(70, "issue"), ...many(40, "pull"), long);

  const { items } = await read();

  const numbers = items.map(({ number }) => number).toSorted((a, b) => a - b);
  expect(numbers).toEqual(Array.from({ length: 111 }, (_, index) => index + 1));
  const [first, ...others] = operations();
  expect(first).toBe("FirstSync");
  expect(others).toEqual(["Issues", "Issues", "PullRequests", "IssueComments"]);
});

test("a full page of both kinds costs 1 point, as it is booked", async () => {
  put(...many(33, "issue"), ...many(33, "pull"));
  fake.control.setRateLimit({ resource: "graphql", used: 40 });
  await read();
  expect(reserved).toMatchObject([{ resource: "graphql", cost: 1, purpose: "import" }]);
  expect(outcomes).toMatchObject([{ isSent: true, numbers: { used: 41 } }]);
});

test("names are only variables", async () => {
  await read();
  expect(bodies).toHaveLength(1);
  expect(bodies[0]?.variables).toEqual({ owner: OWNER, name: "first-app", ownerLogin: OWNER });
  expect(bodies[0]?.query).not.toContain(OWNER);
  expect(bodies[0]?.query).not.toContain("first-app");
});

test("a wrong login of the owner is not sent", async () => {
  target = { ...target, owner: { id: 1, login: `${MARKER}" ) { x }` } };
  const error = await failureOf(read());
  expect(error.code).toBe("invalid_request");
  expect(inspect(error, { depth: null })).not.toContain(MARKER);
  expect(bodies).toEqual([]);
});

describe("a repository that is too heavy for one query is read in three parts", () => {
  const errors = [{ type: "RESOURCE_LIMITS_EXCEEDED", message: MARKER }];
  const half = () => ({ databaseId: repositoryId, pushedAt: OPENED, issues: null });
  test.each<[string, () => Effect]>([
    ["errors alone", () => ({ type: "answer", status: 200, body: { data: null, errors } })],
    [
      "errors beside data",
      () => ({ type: "answer", status: 200, body: { data: { repository: half() }, errors } }),
    ],
    [
      "a part that is missing without an error",
      () => ({ type: "answer", status: 200, body: { data: { repository: half() } } }),
    ],
  ])("%s", async (_, effect) => {
    put({ title: "Bug" }, { kind: "pull", title: "Pull" });
    const parts = await inParts();
    bodies.length = 0;
    failAt("FirstSync", effect(), { times: 9 });

    expect(await read()).toEqual(parts);
    expect(operations()).toEqual(["FirstSync", ...PARTS]);
    expect(lines.join()).not.toContain(MARKER);
  });

  test("504, but only after the retries, because it can be an outage too", async () => {
    put({ title: "Bug" }, { kind: "pull", title: "Pull" });
    const parts = await inParts();
    [bodies, reserved, outcomes] = [[], [], []];
    failAt("FirstSync", { type: "answer", status: 504 }, { times: 9 });

    expect(await read()).toEqual(parts);
    expect(operations()).toEqual([...Array<string>(3).fill("FirstSync"), ...PARTS]);
    expect(waits).toEqual([750, 1_500]);
    // GitHub can have counted each of them.
    expect(reserved.map(({ cost }) => cost)).toEqual([1, 1, 1, 1, 1, 1]);
    expect(outcomes.every(({ isSent }) => isSent)).toBe(true);
  });

  test("504 for an app that may not be retried, at once", async () => {
    target = { ...target, mayRetry: false };
    failAt("FirstSync", { type: "answer", status: 504 }, { times: 9 });
    await read();
    expect(operations()).toEqual(["FirstSync", ...PARTS]);
    expect(waits).toEqual([]);
  });

  test("no answer in time", async () => {
    const slow = {
      ...gateway,
      graphql: (request: Parameters<GithubGateway["graphql"]>[0]) =>
        request.operation === "FirstSync"
          ? Promise.reject(new GatewayError("timeout"))
          : gateway.graphql(request),
    } as GithubGateway;
    put({ title: "Bug" });
    expect((await readFirstSync(slow, target)).items).toMatchObject([{ title: "Bug" }]);
    expect(operations()).toEqual(PARTS);
  });

  test("if a part fails too, the read fails", async () => {
    failAt("FirstSync", { type: "answer", status: 504 }, { times: 3 });
    failAt("Issues", { type: "answer", status: 500 });
    expect(await failureOf(read())).toMatchObject({ code: "server_error" });
  });
});

const LOST: Effect = { type: "disconnect" };
describe("a glitch is retried like that of any other read", () => {
  test.each<[string, Effect]>([
    ["a lost connection", LOST],
    ["502", { type: "answer", status: 502 }],
    ["503", { type: "answer", status: 503 }],
    ["504", { type: "answer", status: 504 }],
  ])("%s, once or twice", async (_, effect) => {
    put({ title: "Bug" });
    for (const times of [1, 2]) {
      [bodies, reserved] = [[], []];
      failAt("FirstSync", effect, { times });
      expect((await read()).items).toMatchObject([{ title: "Bug" }]);
      expect(operations()).toEqual(Array(times + 1).fill("FirstSync"));
      expect(reserved).toHaveLength(times + 1);
    }
  });

  test.each<[code: string, effect: Effect, mayRetry: boolean, attempts: number]>([
    ["network", LOST, true, 3],
    ["network", LOST, false, 1],
    ["server_error", { type: "answer", status: 502 }, true, 3],
    ["server_error", { type: "answer", status: 503 }, true, 3],
    ["server_error", { type: "answer", status: 500 }, true, 1],
  ])(
    "%s that lasts fails the read: %o, retries: %s",
    async (code, effect, mayRetry, count) => {
      target = { ...target, mayRetry };
      failAt("FirstSync", effect, { times: 9 });
      expect(await failureOf(read())).toMatchObject({ code });
      expect(operations()).toEqual(Array(count).fill("FirstSync"));
    },
  );
});

describe("no other failure is tried in parts", () => {
  test("another repository under the same name", async () => {
    fake.control.updateRepository({ id: repositoryId, name: "renamed" });
    fake.control.putRepository({ name: "first-app" });
    expect(await failureOf(read())).toMatchObject({ code: "not_found", isAppFailure: true });
    expect(operations()).toEqual(["FirstSync"]);
  });

  test("a deleted repository", async () => {
    fake.control.removeRepository({ id: repositoryId });
    expect(await failureOf(read())).toMatchObject({ code: "not_found" });
    expect(operations()).toEqual(["FirstSync"]);
  });

  test("a used-up limit", async () => {
    fake.control.setRateLimit({ resource: "graphql", used: 5_000, limit: 5_000 });
    expect(await failureOf(read())).toMatchObject({ code: "rate_limited" });
    expect(operations()).toEqual(["FirstSync"]);
  });

  test("a signal that ends the job", async () => {
    target = { ...target, signal: AbortSignal.abort(new Error("stopped")) };
    await expect(read()).rejects.toThrow("stopped");
    expect(bodies).toEqual([]);
  });
});
