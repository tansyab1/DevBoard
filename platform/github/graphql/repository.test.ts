import { inspect } from "node:util";
import { afterEach, beforeEach, describe, expect, test } from "vitest";
import type { Database } from "@/platform/db";
import { createOutboundFetch, type OutboundFetch } from "@/platform/http/outbound";
import { createLogger } from "@/platform/logging";
import { MAX_SOURCE_BYTES } from "@/platform/markdown";
import { startFakeGithub, type FakeGithub } from "@/tools/fake-github/server";
import {
  createGateway,
  GatewayError,
  type GithubGateway,
  type GraphqlRequest,
  type Outcome,
  type RequestInfo,
} from "../gateway";
import { createPauseRecorder, createProbe } from "../probe";
import { readActivity } from "./activity";
import { KNOWN_PATHS, pagesOf, readDefaultBranch, type DefaultBranch } from "./repository";

const NOW = Date.parse("2026-12-29T12:00:00Z");
const PUSHED = "2026-12-20T10:00:00Z";
const MARKER = "marker-private-text";
const SHA = "0123456789abcdef0123456789abcdef01234567";
/** The list of ADR-0005. */
const ADR_PATHS = [
  ".devboard.yml",
  "ROADMAP.md",
  "docs/roadmap.md",
  "docs/product/roadmap.md",
  "docs/product/prd.md",
  "docs/ux/user-journeys.md",
  "docs/design/ux-spec.md",
  "workflow/state.json",
  "package.json",
  "pyproject.toml",
];

let fake: FakeGithub;
let gateway: GithubGateway;
let lines: string[];
let reserved: RequestInfo[];
let outcomes: Outcome[];
/** What was sent to GraphQL. */
let bodies: { query: string; variables: Record<string, unknown> }[];
let repositoryId: number;
let target: Parameters<typeof readDefaultBranch>[1];

beforeEach(async () => {
  fake = await startFakeGithub({ webUrl: "https://github.com" });
  const token = fake.installationToken();
  [lines, reserved, outcomes, bodies] = [[], [], [], []];
  const outbound = createOutboundFetch({
    environment: "test",
    githubApiUrl: fake.urls.api,
    githubWebUrl: fake.urls.web,
  });
  const fetch: OutboundFetch = (url, init) => {
    if (typeof init?.body === "string") bodies.push(JSON.parse(init.body) as (typeof bodies)[0]);
    return outbound(url, init);
  };
  gateway = createGateway(
    {
      config: { githubApiUrl: fake.urls.api },
      fetch,
      tokens: { get: () => Promise.resolve(token), drop: () => Promise.resolve([]) },
      database: {} as Database,
      clock: { now: () => NOW, wait: () => Promise.resolve() },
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
  const [first] = fake.control.state().repositories;
  if (!first) throw new Error("The fake has no repository");
  repositoryId = first.id;
  target = {
    repository: { owner: "demo-owner", name: first.name },
    repositoryId,
    purpose: "scheduled",
  };
});
afterEach(() => fake.close());

const read = () => readDefaultBranch(gateway, target);
const failureOf = async (reading: Promise<unknown>): Promise<GatewayError> => {
  const error: unknown = await reading.then(
    () => undefined,
    (reason: unknown) => reason,
  );
  if (!(error instanceof GatewayError)) throw new Error(`No GatewayError: ${inspect(error)}`);
  return error;
};
/** Puts files on the default branch and gives them as the read should. */
function push(
  files: Record<string, string>,
  more: { commits?: number; links?: Record<string, string> } = {},
) {
  fake.control.putContent({ repository: repositoryId, files, commits: 3, ...more });
  fake.control.updateRepository({ id: repositoryId, pushedAt: PUSHED });
  const found = fake.control.files({ repository: repositoryId });
  return Object.fromEntries(
    found.map(({ path, sha, size }) => [path, { sha, byteSize: size, isText: true }]),
  );
}
/** The paths of the files that were found. */
const foundIn = ({ files }: DefaultBranch) => KNOWN_PATHS.filter((path) => files[path] !== null);

const REGULAR = 0o100644;
const blob = (more: object = {}) => ({
  __typename: "Blob",
  oid: SHA,
  byteSize: 1,
  isBinary: false,
  ...more,
});
const files = (file: unknown) =>
  Object.fromEntries(ADR_PATHS.map((_, index) => [`file${index}`, index === 0 ? file : null]));
/** An answer of GitHub, built by hand. The first known path gives the value `file`. */
const answer = (file: unknown = null, more: object = {}) => ({
  data: {
    repository: {
      databaseId: repositoryId,
      openIssues: { totalCount: 0 },
      pushedAt: PUSHED,
      defaultBranchRef: {
        target: {
          __typename: "Commit",
          oid: SHA,
          committedDate: PUSHED,
          history: { totalCount: 1 },
          ...files(file),
        },
      },
      ...more,
    },
  },
});
const answerWith = (body: unknown) =>
  fake.control.addFault({
    match: { kind: "graphql" },
    effect: { type: "answer", status: 200, body },
    times: 1,
  });

describe("the default branch", () => {
  test("one request gives the last commit, the number of commits, the number of open issues, the last push, and the ID and size of each known file", async () => {
    const texts = Object.fromEntries(ADR_PATHS.map((path, index) => [path, "é".repeat(index)]));
    const files = push(texts);
    fake.control.putContent({ repository: repositoryId, items: [{ title: "Open" }] });

    expect(await read()).toEqual({
      lastCommit: { sha: expect.stringMatching(/^[0-9a-f]{40}$/) as string, at: new Date(PUSHED) },
      commits: 3,
      openIssues: 1,
      pushedAt: new Date(PUSHED),
      files,
    });
    // An empty file is there, and its size is 0. The size is in bytes.
    expect(files).toMatchObject({
      ".devboard.yml": { byteSize: 0 },
      "ROADMAP.md": { byteSize: 2 },
    });
    expect(bodies).toHaveLength(1);
    expect(fake.control.requests({})).toHaveLength(1);
  });

  test("only the ten known paths are asked for", async () => {
    push({ "README.md": MARKER, "docs/ROADMAP.md": MARKER, "ROADMAP.md": "# Plan" });

    const branch = await read();

    expect(KNOWN_PATHS).toEqual(ADR_PATHS);
    expect(Object.keys(branch.files)).toEqual(ADR_PATHS);
    expect(foundIn(branch)).toEqual(["ROADMAP.md"]);
    const asked = [...(bodies[0]?.query.matchAll(/file\(path: "([^"]*)"\)/g) ?? [])].map(
      ([, path]) => path,
    );
    expect(asked).toEqual(ADR_PATHS);
  });

  test("a missing file is null, and so is a folder in its place", async () => {
    const files = push({ "package.json": "{}" });
    const branch = await read();
    expect(branch.files).toEqual({
      ...Object.fromEntries(ADR_PATHS.map((path) => [path, null])),
      "package.json": files["package.json"],
    });

    // The fake refuses to show a folder, so these answers are built by hand. A submodule names a commit.
    for (const typename of ["Tree", "Commit", "Tag"]) {
      answerWith(answer({ mode: 0o040000, object: { __typename: typename } }));
      expect(foundIn(await read())).toEqual([]);
    }
    // GitHub does not have the commit of another repository.
    answerWith(answer({ mode: 0o160000, object: null }));
    expect(foundIn(await read())).toEqual([]);
  });

  test("a file over 1 MB gives its size and is not downloaded", async () => {
    const files = push({ "ROADMAP.md": "x".repeat(MAX_SOURCE_BYTES + 1) });

    const branch = await read();

    expect(branch.files["ROADMAP.md"]).toEqual(files["ROADMAP.md"]);
    expect(branch.files["ROADMAP.md"]?.byteSize).toBe(MAX_SOURCE_BYTES + 1);
    expect(fake.control.requests({}).map(({ kind }) => kind)).toEqual(["graphql"]);
    // No text is asked for either, so nothing in the answer can be cut off or binary.
    expect(bodies[0]?.query).not.toMatch(/\btext\b|isTruncated/);
  });

  test("a binary file and a symbolic link are no text", async () => {
    const files = push(
      { "ROADMAP.md": "\0\u0001\u0002", "package.json": "{}" },
      { links: { "docs/roadmap.md": "../ROADMAP.md" } },
    );
    const found = (await read()).files;
    expect(found["ROADMAP.md"]).toEqual({ ...files["ROADMAP.md"], isText: false });
    expect(found["docs/roadmap.md"]).toEqual({ ...files["docs/roadmap.md"], isText: false });
    expect(found["package.json"]).toEqual(files["package.json"]);
  });

  test.each([
    ["a file", REGULAR, false, true],
    ["a program", 0o100755, false, true],
    ["a file of which GitHub cannot tell", REGULAR, null, true],
    ["a binary file", REGULAR, true, false],
    ["a link", 0o120000, false, false],
    // GitHub documents the mode as `Int` and gives no example. These would be the digits of Git.
    ["a file, by digits", 100_644, false, true],
    ["a program, by digits", 100_755, false, true],
    ["a link, by digits", 120_000, false, false],
  ])("%s: mode %i, binary %s, is text: %s", async (_, mode, isBinary, isText) => {
    answerWith(answer({ mode, object: blob({ isBinary }) }));
    expect((await read()).files[".devboard.yml"]).toEqual({ sha: SHA, byteSize: 1, isText });
  });

  test("an empty repository has no commit and no file", async () => {
    push({}, { commits: 0 });
    fake.control.putContent({ repository: repositoryId, items: [{ title: "Open" }] });
    const branch = await read();
    expect(branch).toMatchObject({ lastCommit: null, commits: 0, openIssues: 1 });
    expect(foundIn(branch)).toEqual([]);
  });

  test("open issues do not include pull requests", async () => {
    fake.control.putContent({
      repository: repositoryId,
      items: [
        { title: "One" },
        { title: "Two" },
        { title: "Closed", state: "closed" },
        { kind: "pull", title: "Open" },
        { kind: "pull", title: "Draft", draft: true },
      ],
    });
    expect((await read()).openIssues).toBe(2);
  });

  test("nobody has pushed yet, or the last push was to another branch", async () => {
    answerWith(answer(null, { pushedAt: null, defaultBranchRef: null }));
    expect(await read()).toMatchObject({ pushedAt: null, lastCommit: null });
    const later = "2026-12-21T10:00:00Z";
    answerWith(answer(null, { pushedAt: later }));
    expect(await read()).toMatchObject({
      pushedAt: new Date(later),
      lastCommit: { at: new Date(PUSHED) },
    });
  });

  test("a renamed default branch is still the default branch", async () => {
    const files = push({ "ROADMAP.md": "# Plan" });
    const before = await read();
    fake.control.updateRepository({ id: repositoryId, defaultBranch: "trunk" });

    const after = await read();

    expect(after.files["ROADMAP.md"]).toEqual(files["ROADMAP.md"]);
    expect(after.commits).toBe(before.commits);
    expect(after.lastCommit).not.toBeNull();
  });

  test("a commit without a known author, and one named by SHA-256", async () => {
    const oid = "a".repeat(64);
    const target = {
      __typename: "Commit",
      oid,
      committedDate: "2026-12-20T12:00:00+02:00",
      author: null,
      history: { totalCount: 2 },
      ...files(null),
    };
    answerWith(answer(null, { defaultBranchRef: { target } }));
    const { lastCommit } = await read();
    // Nobody's name is asked for or given.
    expect(lastCommit).toEqual({ sha: oid, at: new Date(PUSHED) });
    expect(bodies[0]?.query).not.toContain("author");
  });
});

describe("what fails the read", () => {
  test("an answer with errors fails the read", async () => {
    const errors = [{ type: "RESOURCE_LIMITS_EXCEEDED", message: MARKER }];
    answerWith({ ...answer(), errors });
    const error = await failureOf(read());
    expect(error).toMatchObject({
      code: "graphql_errors",
      errorTypes: ["RESOURCE_LIMITS_EXCEEDED"],
      isAppFailure: true,
    });
    expect(inspect(error, { depth: null }) + lines.join()).not.toContain(MARKER);
  });

  const commit = (more: object) => ({
    defaultBranchRef: {
      target: {
        __typename: "Commit",
        oid: SHA,
        committedDate: PUSHED,
        history: { totalCount: 1 },
        ...files(null),
        ...more,
      },
    },
  });
  test.each<[string, () => unknown]>([
    ["a branch without a commit", () => answer(null, { defaultBranchRef: { target: null } })],
    ["a branch that names something else", () => answer(null, commit({ __typename: "Tree" }))],
    ["a commit of another form", () => answer(null, commit({ oid: MARKER }))],
    ["a commit without a time", () => answer(null, commit({ committedDate: MARKER }))],
    ["no number of commits", () => answer(null, commit({ history: null }))],
    ["no number of issues", () => answer(null, { openIssues: null })],
    ["a last push of another form", () => answer(null, { pushedAt: MARKER })],
    ["no word on the last push", () => answer(null, { pushedAt: undefined })],
    ["a file that the answer leaves out", () => answer(null, commit({ file3: undefined }))],
    ["a file ID of another form", () => answer({ mode: REGULAR, object: blob({ oid: MARKER }) })],
    ["a file without a size", () => answer({ mode: REGULAR, object: blob({ byteSize: null }) })],
    ["a size below 0", () => answer({ mode: REGULAR, object: blob({ byteSize: -1 }) })],
    ["a file without a mode", () => answer({ mode: null, object: blob() })],
    [
      "no word on whether it is binary",
      () => answer({ mode: 1, object: blob({ isBinary: undefined }) }),
    ],
    ["no repository", () => ({ data: { repository: null } })],
  ])("%s", async (_, body) => {
    answerWith(body());
    const error = await failureOf(read());
    expect(error.code).toBe("invalid_response");
    expect(inspect(error, { depth: null }) + lines.join()).not.toContain(MARKER);
  });

  test("another repository under the same name, and a deleted one", async () => {
    fake.control.updateRepository({ id: repositoryId, name: "renamed" });
    // GitHub leads the old name to the new one.
    expect(await read()).toMatchObject({ openIssues: 0 });
    const other = fake.control.putRepository({ name: "first-app" });
    expect(await failureOf(read())).toMatchObject({ code: "not_found" });
    fake.control.removeRepository({ id: other.id });
    fake.control.removeRepository({ id: repositoryId });
    expect(await failureOf(read())).toMatchObject({ code: "not_found" });
  });

  test.each([
    ["scheduled", true],
    ["import", true],
    ["enrich", false],
    ["star_history", false],
  ] as const)("another repository, read as %s: a failure of the app is %s", async (purpose, is) => {
    const reading = readDefaultBranch(gateway, {
      ...target,
      purpose,
      repositoryId: repositoryId + 1,
    });
    expect(await failureOf(reading)).toMatchObject({ code: "not_found", isAppFailure: is });
  });

  test("a list without an end is not believed", async () => {
    let count = 0;
    const read = () => {
      count += 1;
      // Without this, a missing limit would block the test instead of failing it.
      if (count > 600) return Promise.reject(new Error("Read on without a limit"));
      return Promise.resolve({ nodes: [], next: `place ${count}` });
    };
    const readAll = async () => {
      for await (const nodes of pagesOf(read)) expect(nodes).toEqual([]);
    };
    expect(await failureOf(readAll())).toMatchObject({ code: "invalid_response" });
    // As many as for the lists of REST.
    expect(count).toBe(500);
  });
});

test("the lists of issues and pull requests may be as long as those of REST", async () => {
  let count = 0;
  const endless = {
    graphql: ({ schema }: GraphqlRequest) => {
      count += 1;
      // Without this, a missing limit would block the test instead of failing it.
      if (count > 2_000) return Promise.reject(new Error("Read on without a limit"));
      const pageInfo = { hasNextPage: true, endCursor: `place ${count}` };
      const items = { nodes: [], pageInfo };
      return Promise.resolve(schema.parse({ repository: { databaseId: repositoryId, items } }));
    },
  } as unknown as GithubGateway;
  const reading = readActivity(endless, {
    ...target,
    owner: { id: 1, login: "demo-owner" },
    changedSince: null,
  });
  expect(await failureOf(reading)).toMatchObject({ code: "invalid_response" });
  // 50,000 items with 33 on each page.
  expect(count).toBe(1_516);
});

describe("what is sent", () => {
  test("the cost is booked on the GraphQL limit", async () => {
    fake.control.setRateLimit({ resource: "graphql", used: 40 });
    await read();
    expect(reserved).toMatchObject([{ resource: "graphql", cost: 1, purpose: "scheduled" }]);
    // What the fake counts by GitHub's formula.
    expect(outcomes).toMatchObject([{ isSent: true, numbers: { used: 41 } }]);
  });

  test("names are only variables", async () => {
    await read();
    expect(bodies).toMatchObject([{ variables: { owner: "demo-owner", name: "first-app" } }]);
    expect(bodies[0]?.query).not.toMatch(/demo-owner|first-app/);
  });
});
