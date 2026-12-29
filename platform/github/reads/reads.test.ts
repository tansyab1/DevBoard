import { inspect } from "node:util";
import { afterEach, beforeEach, describe, expect, test } from "vitest";
import type { Database } from "@/platform/db";
import { createOutboundFetch } from "@/platform/http/outbound";
import { createLogger } from "@/platform/logging";
import { MAX_SOURCE_BYTES } from "@/platform/markdown";
import { startFakeGithub, type FakeGithub } from "@/tools/fake-github/server";
import { createGateway, GatewayError, type GithubGateway } from "../gateway";
import { createPauseRecorder, createProbe } from "../probe";
import {
  readBlob,
  readContributors,
  readInstallationRepositories,
  readItems,
  readMilestones,
  readNewestItem,
  readReleases,
  readRepository,
} from ".";

const NOW = Date.parse("2026-12-29T12:00:00Z");
const MARKER = "marker-private-text";
const NO_VALIDATOR = { etag: null, lastModified: null };

let fake: FakeGithub;
let gateway: GithubGateway;
let lines: string[];
let repositoryId: number;
let target: { repository: { owner: string; name: string }; purpose: "scheduled" };

beforeEach(async () => {
  // DevBoard takes links to GitHub's own host only, so the fake must write that one.
  fake = await startFakeGithub({ webUrl: "https://github.com" });
  const token = fake.installationToken();
  lines = [];
  const settle = () => Promise.resolve();
  gateway = createGateway(
    {
      config: { githubApiUrl: fake.urls.api },
      fetch: createOutboundFetch({
        environment: "test",
        githubApiUrl: fake.urls.api,
        githubWebUrl: fake.urls.web,
      }),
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
      createBudget: () => ({ reserve: () => Promise.resolve({ isGranted: true, settle }) }),
      createBreaker: () => ({ admit: () => true, test: () => Promise.resolve("closed") }),
    },
  );
  const [first] = fake.control.state().repositories;
  if (!first) throw new Error("The fake has no repository");
  repositoryId = first.id;
  target = { repository: { owner: "demo-owner", name: first.name }, purpose: "scheduled" };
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
/** What the fake received, as path and query. */
const requests = () => fake.control.requests({}).map(({ path, query }) => ({ path, query }));
const answerWith = (kind: string, status: number, body?: unknown) =>
  fake.control.addFault({ match: { kind }, effect: { type: "answer", status, body } });
const issues = (count: number, more: object = {}) =>
  Array.from({ length: count }, (_, index) => ({ title: `Issue ${index + 1}`, ...more }));

/** The gateway, with something that happens at GitHub after this many answers. */
const changedAfter = (answers: number, change: () => void): GithubGateway => {
  let left = answers;
  const rest = async (request: Parameters<GithubGateway["rest"]>[0]) => {
    const answer = await gateway.rest(request);
    if (--left === 0) change();
    return answer;
  };
  return { ...gateway, rest } as GithubGateway;
};
/** 60 of these are more than the 10 MB that one answer may have. */
const LONG_BODY = "漢".repeat(65_536);
const places = () =>
  requests().map(({ query }) => [Number(query.per_page), Number(query.page ?? 1)]);
const smallPages = (first: number) => Array.from({ length: 10 }, (_, index) => [10, first + index]);

describe("repository", () => {
  const read = (more: object = {}) => readRepository(gateway, { ...target, repositoryId, ...more });

  test("gives the facts that DevBoard shows", async () => {
    fake.control.updateRepository({
      id: repositoryId,
      description: "Ein Gerät für 日本語 🚀",
      homepage: "https://example.com/app",
      topics: ["one"],
      stars: 7,
      forks: 2,
      openIssues: 5,
      private: true,
      fork: true,
      archived: true,
      pushedAt: "2026-12-01T10:00:00Z",
    });

    expect(await read()).toEqual({
      isChanged: true,
      validator: { etag: expect.any(String) as string, lastModified: expect.any(Date) as Date },
      data: {
        id: repositoryId,
        owner: "demo-owner",
        name: "first-app",
        isPrivate: true,
        isFork: true,
        isArchived: true,
        description: "Ein Gerät für 日本語 🚀",
        topics: ["one"],
        licence: null,
        homepageUrl: "https://example.com/app",
        stars: 7,
        forks: 2,
        pushedAt: new Date("2026-12-01T10:00:00Z"),
      },
    });
    expect(requests()).toHaveLength(1);
  });

  test("a renamed repository keeps its ID", async () => {
    fake.control.updateRepository({ id: repositoryId, name: "renamed" });
    expect(await read()).toMatchObject({ data: { id: repositoryId, name: "renamed" } });
  });

  test("another ID is discarded", async () => {
    fake.control.updateRepository({ id: repositoryId, name: "renamed" });
    fake.control.putRepository({ name: "first-app", description: MARKER });

    const error = await failureOf(read());

    // The same as for a repository that is gone: a failed sync of the app, and then `installation-reconcile`.
    expect(error).toMatchObject({ code: "not_found", status: undefined, isAppFailure: true });
    expect(inspect(error) + lines.join()).not.toContain(MARKER);
  });

  test.each(["scheduled", "webhook", "manual", "import", "reconcile"] as const)(
    "another ID counts for the app in a sync request: %s",
    async (purpose) => {
      expect(await failureOf(read({ purpose, repositoryId: 1 }))).toMatchObject({
        code: "not_found",
        isAppFailure: true,
      });
    },
  );

  test.each(["enrich", "star_history", "probe", "revoke"] as const)(
    "another ID does not count for the app in any other request: %s",
    async (purpose) => {
      expect(await failureOf(read({ purpose, repositoryId: 1 }))).toMatchObject({
        code: "not_found",
        isAppFailure: false,
      });
    },
  );

  test("a deleted repository is not found", async () => {
    fake.control.removeRepository({ id: repositoryId });
    expect(await failureOf(read())).toMatchObject({ code: "not_found", status: 404 });
  });

  test("a private repository without access is not found", async () => {
    fake.control.updateRepository({ id: repositoryId, private: true });
    fake.control.updateInstallation({ id: 2001, repositoryIds: [] });
    expect(await failureOf(read())).toMatchObject({ code: "not_found", status: 404 });
  });

  test("an unchanged one is not read again", async () => {
    const first = await read();
    const validator = first.isChanged ? first.validator : undefined;
    expect(await read({ validator })).toEqual({ isChanged: false });
  });
});

describe("issues and pull requests", () => {
  test("open issues exclude PRs", async () => {
    const pulls = issues(3, { kind: "pull" });
    fake.control.putContent({
      repository: repositoryId,
      items: [...issues(2), ...pulls, { title: "Done", state: "closed" }],
    });

    const read = await readItems(gateway, { ...target, state: "open" });

    expect(read.issues.map(({ number }) => number)).toEqual([1, 2]);
    expect(read.pullRequests.map(({ number }) => number)).toEqual([3, 4, 5]);
    expect(read.isComplete).toBe(true);
  });

  test("an item has everything that is stored", async () => {
    fake.control.putContent({
      repository: repositoryId,
      items: [
        {
          kind: "pull",
          title: "Merged",
          author: "helper[bot]",
          state: "merged",
          createdAt: "2026-12-01T10:00:00Z",
          closedAt: "2026-12-02T10:00:00Z",
        },
        { kind: "pull", title: "Draft", draft: true },
        { kind: "pull", title: "Refused", state: "closed" },
      ],
    });

    const { pullRequests } = await readItems(gateway, { ...target, state: "all" });

    expect(pullRequests[0]).toEqual({
      id: expect.any(Number) as number,
      number: 1,
      kind: "pull_request",
      title: "Merged",
      author: {
        id: expect.any(Number) as number,
        login: "helper[bot]",
        avatarUrl: expect.stringMatching(
          /^https:\/\/avatars\.githubusercontent\.com\/u\//,
        ) as string,
        isBot: true,
      },
      state: "merged",
      isDraft: false,
      openedAt: new Date("2026-12-01T10:00:00Z"),
      closedAt: new Date("2026-12-02T10:00:00Z"),
      mergedAt: new Date("2026-12-02T10:00:00Z"),
      updatedAt: new Date("2026-12-02T10:00:00Z"),
      url: "https://github.com/demo-owner/first-app/pull/1",
    });
    expect(pullRequests[1]).toMatchObject({ state: "open", isDraft: true, mergedAt: null });
    expect(pullRequests[2]).toMatchObject({ state: "closed", mergedAt: null });
  });

  test("an unknown author is allowed", async () => {
    fake.control.putContent({
      repository: repositoryId,
      items: [{ title: "Lonely", author: null }, { title: "Known" }],
    });
    const read = await readItems(gateway, { ...target, state: "open" });
    expect(read.issues.map(({ author }) => author?.login)).toEqual([undefined, "demo-contributor"]);
    expect(read.issues[0]?.author).toBeNull();
  });

  test("follows pages", async () => {
    fake.control.putContent({ repository: repositoryId, items: issues(201) });

    const read = await readItems(gateway, { ...target, state: "open" });

    expect(read.issues).toHaveLength(201);
    expect(new Set(read.issues.map(({ number }) => number)).size).toBe(201);
    const query = { state: "open", sort: "created", direction: "asc", per_page: "100" };
    expect(requests().map((request) => request.query)).toEqual([
      query,
      { ...query, page: "2" },
      { ...query, page: "3" },
    ]);
  });

  test("follows the pages of a renamed repository", async () => {
    fake.control.putContent({ repository: repositoryId, items: issues(101) });
    fake.control.updateRepository({ id: repositoryId, name: "renamed" });
    const read = await readItems(gateway, { ...target, state: "open" });
    expect(read.issues).toHaveLength(101);
  });

  test("a missing page fails the read", async () => {
    fake.control.putContent({ repository: repositoryId, items: issues(201) });
    fake.control.addFault({
      match: { kind: "issue_list", query: { page: "2" } },
      effect: { type: "answer", status: 500 },
    });
    const error = await failureOf(readItems(gateway, { ...target, state: "open" }));
    expect(error).toMatchObject({ code: "server_error", isAppFailure: true });
  });

  test("a page that is too large is read again in smaller ones, and nothing is missing or doubled", async () => {
    const long = issues(60, { body: LONG_BODY });
    fake.control.putContent({
      repository: repositoryId,
      items: [...issues(130), ...long, ...issues(15)],
    });

    const read = await readItems(gateway, { ...target, state: "open" });

    expect(read.issues.map(({ number }) => number)).toEqual(
      Array.from({ length: 205 }, (_, index) => index + 1),
    );
    expect(read.isComplete).toBe(true);
    expect(places()).toEqual([[100, 1], [100, 2], ...smallPages(11), [100, 3]]);
  });

  test("the first and only page can be too large", async () => {
    fake.control.putContent({ repository: repositoryId, items: issues(60, { body: LONG_BODY }) });
    const read = await readItems(gateway, { ...target, state: "open" });
    expect(read.issues).toHaveLength(60);
    expect(read.isComplete).toBe(true);
    expect(places()).toEqual([[100, 1], ...smallPages(1).slice(0, 6)]);
  });

  test("another answer that cannot be used is not read again", async () => {
    answerWith("issue_list", 200, { wrong: true });
    const error = await failureOf(readItems(gateway, { ...target, state: "open" }));
    expect(error.code).toBe("invalid_response");
    expect(requests()).toHaveLength(1);
  });

  test("the author, the start and the number of pages can be limited", async () => {
    const at = "2026-12-05T10:00:00Z";
    fake.control.putContent({
      repository: repositoryId,
      items: [
        ...issues(120, { author: "one", createdAt: at }),
        { title: "Old", author: "one", createdAt: "2026-12-04T10:00:00Z" },
        { title: "Of another", author: "two", createdAt: at },
      ],
    });

    const read = await readItems(gateway, {
      ...target,
      state: "all",
      creator: "one",
      since: new Date("2026-12-05T10:00:00.700Z"),
      maxPages: 1,
    });

    expect(read.issues).toHaveLength(100);
    expect(read.isComplete).toBe(false);
    expect(requests()).toMatchObject([{ query: { creator: "one", since: at, state: "all" } }]);
  });

  test("the probe gives the item that changed last, in any state", async () => {
    fake.control.putContent({
      repository: repositoryId,
      items: [
        { title: "Old", state: "closed", updatedAt: "2026-12-06T10:00:00Z" },
        { title: "New", updatedAt: "2026-12-05T10:00:00Z", createdAt: "2026-12-05T10:00:00Z" },
      ],
    });

    const probe = await readNewestItem(gateway, target);

    expect(probe).toMatchObject({
      isChanged: true,
      data: { number: 1, updatedAt: new Date("2026-12-06T10:00:00Z") },
    });
    const query = { state: "all", sort: "updated", direction: "desc", per_page: "1" };
    expect(requests()).toMatchObject([{ query }]);
    const validator = probe.isChanged ? probe.validator : null;
    expect(await readNewestItem(gateway, { ...target, validator })).toEqual({ isChanged: false });
  });
});

describe("releases", () => {
  test("gives the 10 newest published ones, newest first", async () => {
    const releases = Array.from({ length: 14 }, (_, index) => ({
      tag: `v${index + 1}`,
      createdAt: `2026-12-${String(index + 1).padStart(2, "0")}T10:00:00Z`,
      body: index === 13 ? "Notes" : null,
      prerelease: index === 13,
    }));
    fake.control.putContent({
      repository: repositoryId,
      releases: [...releases, { tag: "draft", draft: true }],
    });

    const read = await readReleases(gateway, target);

    const found = read.isChanged ? read.data : [];
    expect(found.map(({ tag }) => tag)).toEqual(
      [14, 13, 12, 11, 10, 9, 8, 7, 6, 5].map((number) => `v${number}`),
    );
    expect(found[0]).toEqual({
      id: expect.any(Number) as number,
      tag: "v14",
      publishedAt: new Date("2026-12-14T10:00:00Z"),
      isPrerelease: true,
      notes: "Notes",
      areNotesTooLarge: false,
      url: "https://github.com/demo-owner/first-app/releases/tag/v14",
    });
    expect(found[1]).toMatchObject({ notes: null, areNotesTooLarge: false });
    // One page, although GitHub offers a second one.
    expect(requests()).toMatchObject([{ query: { per_page: "10" } }]);
    const validator = read.isChanged ? read.validator : null;
    expect(await readReleases(gateway, { ...target, validator })).toEqual({ isChanged: false });
  });

  test("notes over 1 MB are left out, and those of 1 MB are not", async () => {
    // Two bytes each, so the size is not the length.
    const half = "é".repeat(MAX_SOURCE_BYTES / 2);
    fake.control.putContent({
      repository: repositoryId,
      releases: [
        { tag: "large", body: `${half}x`, createdAt: "2026-12-02T10:00:00Z" },
        { tag: "fits", body: half, createdAt: "2026-12-01T10:00:00Z" },
      ],
    });
    const read = await readReleases(gateway, target);
    expect(read).toMatchObject({
      data: [
        { tag: "large", notes: null, areNotesTooLarge: true },
        { tag: "fits", notes: half, areNotesTooLarge: false },
      ],
    });
  });
});

test("releases that are too large together are read one by one, without a validator", async () => {
  const releases = Array.from({ length: 12 }, (_, index) => ({
    tag: `v${index + 1}`,
    createdAt: `2026-12-${String(index + 1).padStart(2, "0")}T10:00:00Z`,
    body: "x".repeat(MAX_SOURCE_BYTES + 1),
  }));
  fake.control.putContent({ repository: repositoryId, releases });

  const read = await readReleases(gateway, target);

  expect(read).toMatchObject({ isChanged: true, validator: NO_VALIDATOR });
  expect(read.isChanged && read.data.map(({ tag }) => tag)).toEqual(
    [12, 11, 10, 9, 8, 7, 6, 5, 4, 3].map((number) => `v${number}`),
  );
  expect(places()).toEqual([[10, 1], ...smallPages(1).map(([, page]) => [1, page])]);
});

test("a stored validator is sent only with the whole list of releases", async () => {
  const release = (tag: string) => ({ tag, body: "x".repeat(MAX_SOURCE_BYTES + 1) });
  fake.control.putContent({ repository: repositoryId, releases: [{ tag: "old" }] });
  const old = await readReleases(gateway, target);
  const validator = old.isChanged ? old.validator : null;
  const releases = Array.from({ length: 10 }, (_, index) => release(`v${index}`));
  fake.control.putContent({ repository: repositoryId, releases });
  fake.control.clearRequests();

  const read = await readReleases(gateway, { ...target, validator });

  expect(read).toMatchObject({ isChanged: true, validator: NO_VALIDATOR });
  expect(read.isChanged && read.data).toHaveLength(10);
  const conditional = fake.control.requests({}).map(({ isConditional }) => isConditional);
  expect(conditional).toEqual([true, ...Array.from({ length: 10 }, () => false)]);
});

describe("milestones", () => {
  test("gives the open ones with their numbers of issues", async () => {
    fake.control.putContent({
      repository: repositoryId,
      milestones: [
        { title: "First", dueOn: "2027-01-31T08:00:00Z" },
        { title: "Done", state: "closed" },
        { title: "Later" },
      ],
      items: [...issues(3, { state: "closed", milestone: 1 }), ...issues(1, { milestone: 1 })],
    });

    const read = await readMilestones(gateway, target);

    expect(read).toMatchObject({
      isChanged: true,
      data: [
        {
          number: 1,
          title: "First",
          dueOn: new Date("2027-01-31T08:00:00Z"),
          openIssues: 1,
          closedIssues: 3,
          url: "https://github.com/demo-owner/first-app/milestone/1",
        },
        { number: 3, title: "Later", dueOn: null, openIssues: 0, closedIssues: 0 },
      ],
    });
    expect(requests()).toMatchObject([{ query: { state: "open", per_page: "100" } }]);
  });

  test("changes without a push are seen", async () => {
    fake.control.putContent({ repository: repositoryId, items: issues(1, { milestone: 1 }) });
    const none = await readMilestones(gateway, target);
    expect(none).toMatchObject({ data: [] });

    const again = async (read: typeof none) =>
      readMilestones(gateway, { ...target, validator: read.isChanged ? read.validator : null });
    expect(await again(none)).toEqual({ isChanged: false });

    fake.control.putContent({ repository: repositoryId, milestones: [{ title: "First" }] });
    const first = await again(none);
    expect(first).toMatchObject({ data: [{ openIssues: 1, closedIssues: 0 }] });

    fake.control.putItem({ repository: repositoryId, number: 1, state: "closed" });
    const closed = await again(first);
    expect(closed).toMatchObject({ data: [{ openIssues: 0, closedIssues: 1 }] });
  });

  test.each([
    [99, 1],
    [100, 1],
    [101, 2],
  ])("of %i, a full page gives no validator", async (count, pages) => {
    const milestones = Array.from({ length: count }, (_, index) => ({ title: `M${index}` }));
    fake.control.putContent({ repository: repositoryId, milestones });

    const read = await readMilestones(gateway, target);

    expect(read.isChanged && read.data).toHaveLength(count);
    expect(requests()).toHaveLength(pages);
    // The validator is that of the first page, and says nothing about a second one.
    if (count < 100)
      expect(read).toMatchObject({ validator: { etag: expect.any(String) as string } });
    else expect(read).toMatchObject({ validator: NO_VALIDATOR });
  });
});

test("milestones that are too large together are read in smaller pages, without a validator", async () => {
  const milestones = Array.from({ length: 101 }, (_, index) => ({
    title: `M${index}`,
    ...(index < 60 && { description: LONG_BODY }),
  }));
  fake.control.putContent({ repository: repositoryId, milestones });

  const read = await readMilestones(gateway, target);

  expect(read).toMatchObject({ isChanged: true, validator: NO_VALIDATOR });
  expect(new Set(read.isChanged ? read.data.map(({ number }) => number) : []).size).toBe(101);
  expect(places()).toEqual([[100, 1], ...smallPages(1), [100, 2]]);
});

describe("contents", () => {
  const put = (text: string) => {
    fake.control.putContent({ repository: repositoryId, files: { "ROADMAP.md": text } });
    const [file] = fake.control.files({ repository: repositoryId });
    if (!file) throw new Error("The fake has no file");
    return { ...target, sha: file.sha, byteSize: file.size };
  };

  test("gives the text of a file by its SHA", async () => {
    const text = "# Lộ trình\n\n日本語 🚀\n".repeat(20);
    const file = put(text);
    expect(await readBlob(gateway, file)).toEqual({ isTooLarge: false, text });
    expect(requests()).toEqual([
      { path: `/repos/demo-owner/first-app/git/blobs/${file.sha}`, query: {} },
    ]);
  });

  test("an empty file is empty", async () => {
    expect(await readBlob(gateway, put(""))).toEqual({ isTooLarge: false, text: "" });
  });

  test("a file of 1 MB is read, and a larger one is not asked for", async () => {
    const text = "x".repeat(MAX_SOURCE_BYTES);
    expect(await readBlob(gateway, put(text))).toEqual({ isTooLarge: false, text });
    expect(await readBlob(gateway, put(`${text}x`))).toEqual({ isTooLarge: true });
    expect(requests()).toHaveLength(1);
  });

  test("a missing file is not found", async () => {
    const file = { ...target, sha: "0".repeat(40), byteSize: 1 };
    expect(await failureOf(readBlob(gateway, file))).toMatchObject({
      code: "not_found",
      status: 404,
    });
  });

  test.each(["", "main", "../../issues", "A".repeat(40), "0".repeat(41)])(
    "%j is no SHA, and nothing is sent",
    async (sha) => {
      const error = await failureOf(readBlob(gateway, { ...target, sha, byteSize: 1 }));
      expect(error.code).toBe("invalid_request");
      expect(requests()).toEqual([]);
    },
  );
});

describe("contributors", () => {
  const read = () => readContributors(gateway, { ...target, purpose: "enrich" });
  const people = (count: number) =>
    Array.from({ length: count }, (_, index) => ({
      login: `person-${index}`,
      contributions: count - index,
    }));

  test("gives everybody, the most active first", async () => {
    fake.control.putContent({ repository: repositoryId, commits: 9, contributors: people(123) });

    const { contributors, isComplete } = await read();

    expect(contributors).toHaveLength(123);
    expect(isComplete).toBe(true);
    expect(contributors[0]).toEqual({
      id: expect.any(Number) as number,
      login: "person-0",
      avatarUrl: expect.stringContaining("https://avatars.githubusercontent.com/") as string,
      isBot: false,
      contributions: 123,
    });
    expect(requests().map(({ query }) => query)).toEqual([
      { per_page: "100" },
      { per_page: "100", page: "2" },
    ]);
  });

  test("an empty repository has none", async () => {
    expect(await read()).toEqual({ contributors: [], isComplete: true });
  });

  test("reads at most 5 pages, and says that there are more", async () => {
    const person = { id: 0, login: "person", avatar_url: "", type: "User", contributions: 1 };
    let id = 0;
    const endless: GithubGateway = {
      ...gateway,
      rest: ({ schema, parameters }) =>
        Promise.resolve({
          isChanged: true as const,
          data: schema.parse([{ ...person, id: ++id }]),
          validator: NO_VALIDATOR,
          nextPage: { page: String(Number(parameters?.page ?? 1) + 1) },
        }),
    };
    const { contributors, isComplete } = await readContributors(endless, target);
    expect(contributors).toHaveLength(5);
    expect(isComplete).toBe(false);
  });
});

describe("repositories of the installation", () => {
  const read = () => readInstallationRepositories(gateway, { purpose: "reconcile" });

  test("lists the repositories of an installation over all pages", async () => {
    const repositories = Array.from({ length: 201 }, (_, index) => ({ name: `app-${index}` }));
    fake.control.load({ repositories: [...repositories, { name: "hidden", private: true }] });

    const found = await read();

    expect(found.repositories).toHaveLength(202);
    expect(found.isComplete).toBe(true);
    expect(found.repositories[0]).toMatchObject({ owner: "demo-owner", name: "app-0" });
    expect(found.repositories.at(-1)).toMatchObject({ name: "hidden", isPrivate: true });
    expect(requests()).toMatchObject([
      { path: "/installation/repositories", query: { per_page: "100" } },
      { query: { page: "2" } },
      { query: { page: "3" } },
    ]);
  });

  const load = (count: number) =>
    fake.control.load({
      repositories: Array.from({ length: count }, (_, index) => ({
        id: index + 1,
        name: `app-${index}`,
      })),
    });

  test("a repository that is on no page, because another one left, makes the list incomplete", async () => {
    load(201);
    const during = changedAfter(1, () => fake.control.removeRepository({ id: 1 }));

    const found = await readInstallationRepositories(during, { purpose: "reconcile" });

    // Still granted, but now it is on the first page, which was read before.
    expect(found.repositories.map(({ id }) => id)).not.toContain(101);
    // As many as the last page counts, so only the count of the first page tells it.
    expect(found.repositories).toHaveLength(200);
    expect(found.isComplete).toBe(false);
  });

  test("a repository that comes during the read makes the list incomplete", async () => {
    load(101);
    const during = changedAfter(1, () => fake.control.putRepository({ name: "new" }));
    const found = await readInstallationRepositories(during, { purpose: "reconcile" });
    expect(found.repositories).toHaveLength(102);
    expect(found.isComplete).toBe(false);
  });

  test("one 502 is repeated, and the list is complete", async () => {
    fake.control.addFault({
      match: { kind: "repository_list" },
      effect: { type: "answer", status: 502 },
      times: 1,
    });
    const found = await read();
    expect(found.repositories).toHaveLength(3);
    expect(found.isComplete).toBe(true);
    expect(requests()).toHaveLength(2);
  });

  test("an installation without repositories gives an empty, complete list", async () => {
    fake.control.updateInstallation({ id: 2001, repositoryIds: [] });
    expect(await read()).toEqual({ repositories: [], isComplete: true });
  });

  test("a list with fewer repositories than GitHub counts is not complete", async () => {
    answerWith("repository_list", 200, { total_count: 2, repositories: [] });
    expect(await read()).toEqual({ repositories: [], isComplete: false });
  });

  test("a failure is none of an app", async () => {
    answerWith("repository_list", 500);
    expect(await failureOf(read())).toMatchObject({ code: "server_error", isAppFailure: false });
  });
});

test("an empty repository has no items, releases or milestones", async () => {
  expect(await readItems(gateway, { ...target, state: "open" })).toEqual({
    issues: [],
    pullRequests: [],
    isComplete: true,
  });
  expect(await readNewestItem(gateway, target)).toMatchObject({ isChanged: true, data: null });
  expect(await readReleases(gateway, target)).toMatchObject({ isChanged: true, data: [] });
  expect(await readMilestones(gateway, target)).toMatchObject({ isChanged: true, data: [] });
});

test("no text of an answer reaches an error or the log", async () => {
  const body = [{ id: MARKER, title: MARKER }];
  for (const kind of ["issue_list", "release_list", "milestone_list", "contributor_list"]) {
    answerWith(kind, 200, body);
  }
  const errors = [
    await failureOf(readItems(gateway, { ...target, state: "open" })),
    await failureOf(readReleases(gateway, target)),
    await failureOf(readMilestones(gateway, target)),
    await failureOf(readContributors(gateway, target)),
  ];
  expect(errors.map(({ code }) => code)).toEqual(errors.map(() => "invalid_response"));
  expect(inspect(errors, { depth: null }) + lines.join()).not.toContain(MARKER);
});
