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
import { earlierItemsOf, readActivity, readActivityItem, readItemsOfAuthor } from ".";

const NOW = Date.parse("2026-12-29T12:00:00Z");
const MARKER = "marker-private-text";
const OPENED = "2026-12-01T10:00:00Z";
const ANSWERED = "2026-12-02T10:00:00Z";
const OWNER = "demo-owner";
const FULL_NAME = "demo-owner/first-app";

let fake: FakeGithub;
let gateway: GithubGateway;
let lines: string[];
let reserved: RequestInfo[];
let outcomes: Outcome[];
/** What was sent to GraphQL. */
let bodies: { query: string; operationName: string; variables: Record<string, unknown> }[];
type Effect = Parameters<FakeGithub["control"]["addFault"]>[0]["effect"];
/** Faults for one operation. The fake counts requests of a kind, and all of these are of one kind. */
let faults: { operationName: string; effect: Effect; skip: number; times: number }[];
let repositoryId: number;
let target: Parameters<typeof readActivityItem>[1];

beforeEach(async () => {
  // DevBoard takes links to GitHub's own host only, so the fake must write that one.
  fake = await startFakeGithub({ webUrl: "https://github.com" });
  const token = fake.installationToken();
  [lines, reserved, outcomes, bodies, faults] = [[], [], [], [], []];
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
  const { repositories, accounts } = fake.control.state();
  const [first] = repositories;
  const owner = accounts.find(({ login }) => login === OWNER);
  if (!first || !owner) throw new Error("The fake has no repository or no owner");
  repositoryId = first.id;
  target = {
    repository: { owner: OWNER, name: first.name },
    repositoryId,
    owner: { id: owner.id, login: OWNER },
    purpose: "scheduled",
    kind: "issue",
    number: 1,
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
/** The next answer to an operation, instead of that of the fake. */
const answerTo = (operationName: string, body: unknown) =>
  failAt(operationName, { type: "answer", status: 200, body });

type Items = NonNullable<Parameters<FakeGithub["control"]["putContent"]>[0]["items"]>;
const put = (...items: Items) =>
  fake.control.putContent({
    repository: repositoryId,
    items: items.map((item) => ({ createdAt: OPENED, ...item })),
  });
const comments = (count: number, author = "somebody") =>
  Array.from({ length: count }, () => ({ author, at: OPENED }));
const answer = (author: string | null, at = ANSWERED) => ({ author, at });

const readAll = (changedSince: Date | null = null) =>
  readActivity(gateway, { ...target, changedSince });
const readOne = (more: Partial<typeof target> = {}) =>
  readActivityItem(gateway, { ...target, ...more });
/** When the owner answered item 1, as each of the two reads sees it. */
async function answeredAt(kind: "issue" | "pull_request" = "issue") {
  const [fromList] = await readAll();
  const byNumber = await readOne({ kind });
  if (!fromList || !byNumber) throw new Error("The item was not read");
  expect(byNumber).toEqual(fromList);
  return fromList.firstOwnerResponseAt;
}

describe("the first response of the owner", () => {
  test("the 60th comment by the owner is found", async () => {
    put({ title: "Long", comments: [...comments(59), answer(OWNER), ...comments(80)] });

    const [item] = await readAll();

    expect(item?.firstOwnerResponseAt).toEqual(new Date(ANSWERED));
    // 20 with the item, and two pages of 20. The rest is not read.
    expect(operations()).toEqual(["Issues", "PullRequests", "IssueComments", "IssueComments"]);
  });

  test("the 60th comment on a pull request is found", async () => {
    const long = [...comments(59), answer(OWNER)];
    put({ kind: "pull", title: "Long", comments: long });
    expect(await answeredAt("pull_request")).toEqual(new Date(ANSWERED));
  });

  test("at most 120 comments are read for each item", async () => {
    put(
      { title: "120", comments: [...comments(119), answer(OWNER)] },
      { title: "121", comments: [...comments(120), answer(OWNER)] },
    );

    const items = await readAll();

    expect(items.map((item) => item.firstOwnerResponseAt)).toEqual([new Date(ANSWERED), null]);
    const pages = bodies.filter(({ operationName }) => operationName === "IssueComments");
    expect(pages.map(({ variables }) => variables.number)).toEqual([1, 1, 1, 1, 1, 2, 2, 2, 2, 2]);
  });

  test("an answer on the first page needs no other one", async () => {
    put({ title: "Long", comments: [answer(OWNER), ...comments(60)] });
    expect(await readAll()).toMatchObject([{ firstOwnerResponseAt: new Date(ANSWERED) }]);
    expect(operations()).toEqual(["Issues", "PullRequests"]);
  });

  test("reviews and review comments count", async () => {
    put(
      {
        kind: "pull",
        title: "Approved",
        reviews: [{ author: OWNER, at: ANSWERED, state: "APPROVED" }],
      },
      {
        kind: "pull",
        title: "Only comments on lines",
        // GitHub puts each comment on a line into a review of its author.
        reviews: [{ author: OWNER, at: ANSWERED, comments: [answer(OWNER)] }],
      },
      { kind: "pull", title: "Of others", reviews: [{ author: "somebody", at: ANSWERED }] },
    );
    const items = await readAll();
    expect(items.map((item) => item.firstOwnerResponseAt)).toEqual([
      new Date(ANSWERED),
      new Date(ANSWERED),
      null,
    ]);
  });

  test("the owner's review is found behind many of others", async () => {
    const others = Array.from({ length: 12 }, () => ({ author: "somebody", at: OPENED }));
    put({ kind: "pull", title: "Busy", reviews: [...others, { author: OWNER, at: ANSWERED }] });
    expect(await answeredAt("pull_request")).toEqual(new Date(ANSWERED));
  });

  test("no more comments are read for items of the owner and of bots, which never wait", async () => {
    const long = [...comments(30), answer(OWNER)];
    put(
      { title: "Of a bot", author: "helper[bot]", comments: long },
      { kind: "pull", title: "Of a bot", author: "helper[bot]", comments: long },
      { title: "Of the owner", author: OWNER, comments: long },
      { kind: "pull", title: "Of the owner", author: OWNER, comments: long },
      { title: "Of a deleted account", author: null, comments: long },
      { kind: "pull", title: "Answered early", author: "helper[bot]", comments: [answer(OWNER)] },
    );

    const items = await readAll();

    expect(operations()).toEqual(["Issues", "PullRequests", "IssueComments"]);
    const answered = items.filter((item) => item.firstOwnerResponseAt !== null);
    // What came with the item is still given.
    expect(answered.map(({ number }) => number).toSorted()).toEqual([5, 6]);
  });

  describe("a review does not hide an earlier comment", () => {
    const LATER = "2026-12-09T10:00:00Z";
    const read = async (more: object, reviewedAt: string) => {
      put({ kind: "pull", title: "Pull", reviews: [{ author: OWNER, at: reviewedAt }], ...more });
      const [item] = await readAll();
      const pages = operations().filter((name) => name === "PullRequestComments").length;
      return { at: item?.firstOwnerResponseAt, pages };
    };
    const at = (time: string, count: number) =>
      Array.from({ length: count }, () => ({ author: "somebody", at: time }));

    test("comment 25 counts, and not the review a week later", async () => {
      const long = [...comments(24), answer(OWNER), ...at(ANSWERED, 60)];
      expect(await read({ comments: long }, LATER)).toEqual({ at: new Date(ANSWERED), pages: 1 });
    });

    test("no more pages are read than up to the review", async () => {
      const long = [...comments(50), ...at(LATER, 60), answer(OWNER, LATER)];
      expect(await read({ comments: long }, ANSWERED)).toEqual({
        at: new Date(ANSWERED),
        pages: 2,
      });
    });

    test("no page is read if the first comments go up to the review", async () => {
      const long = [...comments(19), ...at(LATER, 60)];
      expect(await read({ comments: long }, ANSWERED)).toEqual({
        at: new Date(ANSWERED),
        pages: 0,
      });
    });

    test("no page is read after a comment at the very time of the review", async () => {
      const long = [...comments(19), ...at(ANSWERED, 60)];
      expect(await read({ comments: long }, ANSWERED)).toEqual({
        at: new Date(ANSWERED),
        pages: 0,
      });
    });

    test("the review counts if the comments end without one of the owner", async () => {
      expect(await read({ comments: comments(30) }, LATER)).toEqual({
        at: new Date(LATER),
        pages: 1,
      });
    });

    test("the review counts if an earlier comment is behind the first 120", async () => {
      const long = [...comments(120), answer(OWNER), ...comments(30)];
      expect(await read({ comments: long }, LATER)).toEqual({ at: new Date(LATER), pages: 5 });
    });
  });

  test("the earliest answer of any kind counts", async () => {
    const [early, late] = ["2026-12-03T10:00:00Z", "2026-12-04T10:00:00Z"];
    const review = (at: string) => ({ author: OWNER, at });
    put({
      kind: "pull",
      title: "Busy",
      comments: [answer(OWNER, late)],
      reviews: [review(late), review(early)],
    });
    expect(await answeredAt("pull_request")).toEqual(new Date(early));
  });

  test("bots do not count", async () => {
    // GraphQL gives the login of a bot without `[bot]`, so this one looks like the owner.
    const bot = `${OWNER}[bot]`;
    put(
      { title: "Issue", comments: [answer(bot), answer("dependabot[bot]"), answer(null)] },
      { kind: "pull", title: "Pull", reviews: [{ author: bot, at: ANSWERED }] },
    );
    const items = await readAll();
    expect(items.map((item) => item.firstOwnerResponseAt)).toEqual([null, null]);
  });

  test("a review that is not sent yet is no answer, and neither is one of a namesake", async () => {
    put({ kind: "pull", title: "Pull" });
    const [item] = await readAll();
    const review = (id: number, submittedAt: string | null) => ({
      author: { __typename: "User", databaseId: id },
      submittedAt,
    });
    const node = {
      ...pullNode(),
      reviews: { nodes: [review(target.owner.id, null), review(1, ANSWERED)] },
    };
    answerTo("PullRequests", page([node]));
    expect(await readAll()).toMatchObject([{ number: item?.number, firstOwnerResponseAt: null }]);
  });
});

/** An answer of GitHub, built by hand. */
const pullNode = () => ({
  number: 1,
  title: "Pull",
  url: `https://github.com/${FULL_NAME}/pull/1`,
  state: "OPEN",
  createdAt: OPENED,
  updatedAt: OPENED,
  closedAt: null,
  mergedAt: null,
  isDraft: false,
  author: null as unknown,
  comments: { nodes: [] as unknown, pageInfo: { hasNextPage: false, endCursor: null } },
  reviews: { nodes: [] as unknown } as unknown,
  timelineItems: { nodes: [] },
});
const LAST_PAGE = { hasNextPage: false, endCursor: null as string | null };
const page = (nodes: unknown, pageInfo: object = LAST_PAGE) => ({
  data: { repository: { databaseId: repositoryId, items: { nodes, pageInfo } } },
});

describe("the fields of an item", () => {
  test("an item has everything that is stored", async () => {
    put(
      {
        kind: "pull",
        title: "Merged",
        author: "helper[bot]",
        state: "merged",
        closedAt: "2026-12-05T10:00:00Z",
        draftChanges: [
          { at: "2026-12-02T10:00:00Z", draft: false },
          { at: "2026-12-03T10:00:00Z", draft: true },
          { at: "2026-12-04T10:00:00Z", draft: false },
        ],
      },
      { title: "Closed", state: "closed", author: null, closedAt: "2026-12-05T10:00:00Z" },
      { kind: "pull", title: "Draft", draft: true },
    );

    const merged = await readOne({ kind: "pull_request" });

    expect(merged).toEqual({
      kind: "pull_request",
      number: 1,
      title: "Merged",
      author: {
        id: expect.any(Number) as number,
        // The same name as in the answers of REST.
        login: "helper[bot]",
        avatarUrl: expect.stringMatching(
          /^https:\/\/avatars\.githubusercontent\.com\/u\//,
        ) as string,
        isBot: true,
      },
      state: "merged",
      isDraft: false,
      openedAt: new Date(OPENED),
      updatedAt: new Date("2026-12-05T10:00:00Z"),
      closedAt: new Date("2026-12-05T10:00:00Z"),
      mergedAt: new Date("2026-12-05T10:00:00Z"),
      url: `https://github.com/${FULL_NAME}/pull/1`,
      readyAt: new Date("2026-12-04T10:00:00Z"),
      firstOwnerResponseAt: null,
    });
    expect(await readOne({ number: 2 })).toMatchObject({
      kind: "issue",
      author: null,
      state: "closed",
      isDraft: false,
      mergedAt: null,
      readyAt: null,
      url: `https://github.com/${FULL_NAME}/issues/2`,
    });
    expect(await readOne({ kind: "pull_request", number: 3 })).toMatchObject({
      isDraft: true,
      state: "open",
      readyAt: null,
    });
  });

  test("an author without an ID of a user is unknown", async () => {
    const author = {
      __typename: "Mannequin",
      login: "imported",
      avatarUrl: "https://avatars.githubusercontent.com/u/1",
    };
    answerTo("PullRequests", page([{ ...pullNode(), author }]));
    expect(await readAll()).toMatchObject([{ author: null }]);
  });

  test.each([
    ["issue", "Issue", "Issues", "issues"],
    ["pull_request", "PullRequest", "PullRequests", "pull"],
  ] as const)("an address on another host is replaced (%s)", async (kind, one, list, path) => {
    const node = { ...pullNode(), number: 7, url: `https://example.com/${MARKER}` };
    const url = `https://github.com/${FULL_NAME}/${path}/7`;

    answerTo(list, page([node]));
    expect(await readAll()).toMatchObject([{ kind, url }]);

    const item = { ...node, repository: { databaseId: repositoryId } };
    answerTo(one, { data: { repository: { databaseId: repositoryId, item } } });
    expect(await readOne({ kind, number: 7 })).toMatchObject({ kind, url });
  });
});

describe("up to where items are read", () => {
  const LIMIT = new Date("2026-12-10T10:00:00.700Z");
  const day = (number: number) => `2026-12-${String(number).padStart(2, "0")}T10:00:00Z`;
  const many = (count: number, item: Omit<Items[number], "title">): Items =>
    Array.from({ length: count }, (_, index) => ({ title: `Item ${index + 1}`, ...item }));
  const numbersOf = (items: readonly { number: number }[]) => items.map(({ number }) => number);

  test("pull requests are read newest first until the limit", async () => {
    put(
      ...many(70, { kind: "pull", updatedAt: day(9) }),
      { kind: "pull", title: "At the limit", updatedAt: day(10) },
      { kind: "pull", title: "New", updatedAt: day(11) },
    );

    const items = await readAll(LIMIT);

    // The limit goes down to the whole second, as the times of GitHub are.
    expect(numbersOf(items)).toEqual([72, 71]);
    expect(operations()).toEqual(["Issues", "PullRequests"]);
  });

  test("all pages up to the limit are read, in every state", async () => {
    put(
      ...many(50, { updatedAt: day(11) }),
      ...many(40, { kind: "pull", updatedAt: day(12) }),
      { title: "Closed", state: "closed", updatedAt: day(11) },
      { kind: "pull", title: "Closed", state: "closed", updatedAt: day(11) },
      { kind: "pull", title: "Merged", state: "merged", updatedAt: day(11) },
      { title: "Old", updatedAt: day(9) },
    );

    const items = await readAll(LIMIT);

    expect(numbersOf(items).toSorted((a, b) => a - b)).toEqual(
      Array.from({ length: 93 }, (_, index) => index + 1),
    );
    expect(operations()).toEqual(["Issues", "Issues", "PullRequests", "PullRequests"]);
  });

  test("without a limit all open items are read, and no others", async () => {
    put(
      ...many(40, { updatedAt: day(1) }),
      ...many(40, { kind: "pull", updatedAt: day(1) }),
      { title: "Closed", state: "closed" },
      { kind: "pull", title: "Merged", state: "merged" },
    );
    expect(numbersOf(await readAll())).toEqual(Array.from({ length: 80 }, (_, i) => i + 1));
  });

  test("an item on two pages is given once, as it was read last", async () => {
    const next = { hasNextPage: true, endCursor: "next" };
    answerTo("PullRequests", page([{ ...pullNode(), title: "Before" }], next));
    answerTo("PullRequests", page([{ ...pullNode(), title: "After" }]));
    expect(await readAll()).toMatchObject([{ number: 1, title: "After" }]);
  });

  test("an empty repository has no items", async () => {
    expect(await readAll()).toEqual([]);
  });
});

describe("what fails the read", () => {
  test("a missing page or an answer with errors fails the read", async () => {
    put(...Array.from({ length: 40 }, (_, index) => ({ title: `Item ${index}` })), {
      kind: "pull",
      title: "Pull",
    });
    failAt("Issues", { type: "answer", status: 500 }, { skip: 1 });
    expect(await failureOf(readAll())).toMatchObject({ code: "server_error", isAppFailure: true });

    // The data is there, and an error too. GitHub documents that for a query that is too expensive.
    const errors = [{ type: "RESOURCE_LIMITS_EXCEEDED", message: MARKER }];
    answerTo("PullRequests", { ...page([pullNode()]), errors });
    const error = await failureOf(readAll());
    expect(error).toMatchObject({
      code: "graphql_errors",
      errorTypes: ["RESOURCE_LIMITS_EXCEEDED"],
    });
    expect(inspect(error) + lines.join()).not.toContain(MARKER);
  });

  test("a missing page of comments fails it too", async () => {
    put({ title: "Long", comments: comments(60) });
    failAt("IssueComments", { type: "answer", status: 500 }, { skip: 1 });
    expect(await failureOf(readAll())).toMatchObject({ code: "server_error" });
  });

  const oneComment = (nodes: unknown) => ({ comments: { nodes, pageInfo: LAST_PAGE } });
  test.each<[string, () => unknown]>([
    ["an item that is null", () => page([null])],
    ["no list of items", () => page(null)],
    ["no repository", () => ({ data: { repository: null } })],
    ["a comment that is null", () => page([{ ...pullNode(), ...oneComment([null]) }])],
    ["no reviews", () => page([{ ...pullNode(), reviews: null }])],
    [
      "a user without an ID",
      () => {
        const author = { __typename: "User", databaseId: null };
        return page([{ ...pullNode(), ...oneComment([{ author, createdAt: OPENED }]) }]);
      },
    ],
    [
      "a login of another form",
      () => {
        const author = { __typename: "User", databaseId: 1, login: MARKER + '" ', avatarUrl: "" };
        return page([{ ...pullNode(), author }]);
      },
    ],
    ["a title that is too long", () => page([{ ...pullNode(), title: MARKER.repeat(100) }])],
    ["a page without its place", () => page([], { hasNextPage: true, endCursor: null })],
    [
      "a place that is too long",
      () => page([], { hasNextPage: true, endCursor: "x".repeat(5_000) }),
    ],
  ])("%s", async (_, body) => {
    answerTo("PullRequests", body());
    const error = await failureOf(readAll());
    expect(error.code).toBe("invalid_response");
    expect(inspect(error, { depth: null }) + lines.join()).not.toContain(MARKER);
  });

  test("pages that lead in a circle", async () => {
    const next = { hasNextPage: true, endCursor: "same" };
    failAt("PullRequests", { type: "answer", status: 200, body: page([], next) }, { times: 9 });
    expect(await failureOf(readAll())).toMatchObject({ code: "invalid_response" });
    expect(operations()).toEqual(["Issues", "PullRequests", "PullRequests"]);
  });

  test("another repository under the same name", async () => {
    fake.control.updateRepository({ id: repositoryId, name: "renamed" });
    const other = fake.control.putRepository({ name: "first-app" });
    fake.control.putContent({ repository: other.id, items: [{ title: MARKER }] });

    for (const read of [readAll(), readOne()]) {
      expect(await failureOf(read)).toMatchObject({ code: "not_found", isAppFailure: true });
    }
  });

  test("a deleted repository", async () => {
    fake.control.removeRepository({ id: repositoryId });
    const failure = { code: "not_found", errorTypes: ["NOT_FOUND"] };
    expect(await failureOf(readAll())).toMatchObject(failure);
    // No item may look deleted because of that.
    expect(await failureOf(readOne())).toMatchObject(failure);
  });

  test("a signal ends it", async () => {
    const signal = AbortSignal.abort(new Error("stopped"));
    const read = readActivity(gateway, { ...target, changedSince: null, signal });
    await expect(read).rejects.toThrow("stopped");
    expect(bodies).toEqual([]);
  });
});

describe("an item that is deleted while its comments are read", () => {
  /** The gateway, with something that happens at GitHub after both lists were read. */
  const afterLists = (change: () => void): GithubGateway => ({
    ...gateway,
    graphql: async (request) => {
      const read = await gateway.graphql(request);
      if (request.operation === "PullRequests") change();
      return read;
    },
  });
  const long = [...comments(30), answer(OWNER)];
  const read = (change: () => void) =>
    readActivity(afterLists(change), { ...target, changedSince: null });

  test("is left out, and the others stay", async () => {
    put({ title: "Gone", comments: long }, { title: "Here", comments: long });

    const items = await read(() => put({ number: 2, title: "Here", comments: long }));

    expect(items).toMatchObject([{ number: 2, firstOwnerResponseAt: new Date(ANSWERED) }]);
    expect(operations().slice(2)).toEqual(["IssueComments", "Repository", "IssueComments"]);
  });

  test("is left out too if GitHub names no error", async () => {
    put({ title: "Gone", comments: long });
    const data = { repository: { databaseId: repositoryId, item: null } };
    expect(await read(() => answerTo("IssueComments", { data }))).toEqual([]);
  });

  test("fails the read if the repository is gone", async () => {
    put({ title: "Gone", comments: long });
    const gone = read(() => fake.control.removeRepository({ id: repositoryId }));
    expect(await failureOf(gone)).toMatchObject({ code: "not_found", isAppFailure: true });
  });
});

describe("one item", () => {
  test("an item is read by its number, also one that GitHub deleted or moved", async () => {
    put({ title: "Here", comments: [...comments(25), answer(OWNER)] });
    expect(await readOne()).toMatchObject({
      title: "Here",
      firstOwnerResponseAt: new Date(ANSWERED),
    });

    expect(await readOne({ number: 7 })).toBeNull();
    expect(await readOne({ kind: "pull_request", number: 1 })).toBeNull();

    // If GitHub leads to the new place of an issue, it is no longer one of this repository.
    const item = { ...pullNode(), repository: { databaseId: repositoryId + 1 } };
    answerTo("Issue", { data: { repository: { databaseId: repositoryId, item } } });
    expect(await readOne()).toBeNull();
    answerTo("Issue", { data: { repository: { databaseId: repositoryId, item: null } } });
    expect(await readOne()).toBeNull();
  });

  test("another error does not mean that it is gone", async () => {
    const errors = [{ type: "NOT_FOUND" }, { type: "FORBIDDEN" }];
    answerTo("Issue", { data: { repository: null }, errors });
    expect(await failureOf(readOne())).toMatchObject({ code: "graphql_errors" });
    answerTo("Issue", { data: { repository: null }, errors: [{ message: "Without a type" }] });
    expect(await failureOf(readOne())).toMatchObject({ code: "graphql_errors" });
  });
});

describe("what is sent", () => {
  test("cost is booked on the GraphQL limit", async () => {
    put(
      { title: "Issue", comments: comments(41) },
      { kind: "pull", title: "Pull", comments: comments(41) },
    );
    fake.control.setRateLimit({ resource: "graphql", used: 40 });

    await readAll();
    await readOne();
    await readOne({ kind: "pull_request", number: 2 });
    await readOne({ number: 9 });

    expect(new Set(operations())).toEqual(
      new Set([
        ...["Issues", "PullRequests", "IssueComments", "PullRequestComments"],
        ...["Issue", "PullRequest", "Repository"],
      ]),
    );
    expect(reserved).toEqual(
      reserved.map(() => expect.objectContaining({ resource: "graphql", cost: 1 }) as object),
    );
    // What the fake counts by GitHub's formula, after each request.
    const used = outcomes.map((outcome) => outcome.isSent && outcome.numbers?.used);
    expect(used).toEqual(outcomes.map((_, index) => 41 + index));
  });

  test("a cost that is higher than expected does not end the read, and reaches the budget", async () => {
    put({ title: "Issue" });
    failAt("Issues", {
      type: "answer",
      status: 200,
      headers: {
        "x-ratelimit-resource": "graphql",
        "x-ratelimit-limit": "5000",
        "x-ratelimit-used": "900",
        "x-ratelimit-remaining": "4100",
        "x-ratelimit-reset": String(NOW / 1_000 + 60),
      },
      body: page([]),
    });
    expect(await readAll()).toEqual([]);
    expect(outcomes[0]).toMatchObject({ isSent: true, numbers: { used: 900 } });
  });

  test("names and places are only variables, and the queries are always the same", async () => {
    put({ title: "Long", comments: comments(41) }, { kind: "pull", title: "Pull" });
    await readAll(new Date(OPENED));
    await readOne();

    for (const { query, variables } of bodies) {
      expect(variables).toMatchObject({ owner: OWNER, name: "first-app" });
      expect(query).not.toContain(OWNER);
      expect(query).not.toContain("first-app");
    }
    const queries = new Map(bodies.map(({ operationName, query }) => [operationName, query]));
    bodies.length = 0;
    await readAll();
    for (const { operationName, query } of bodies) expect(query).toBe(queries.get(operationName));
  });

  test.each<[string, object]>([
    ["login", { owner: { id: 1, login: `${MARKER}" ) { x }` } }],
    ["ID of the owner", { owner: { id: 0, login: OWNER } }],
    ["ID of the repository", { repositoryId: -1 }],
    ["repository", { repository: { owner: `${MARKER} x`, name: "first-app" } }],
    ["name", { repository: { owner: OWNER, name: `${MARKER}/x` } }],
    ["number", { number: 1.5 }],
  ])("a wrong %s is not sent", async (_, wrong) => {
    const error = await failureOf(readOne(wrong));
    expect(error.code).toBe("invalid_request");
    expect(inspect(error, { depth: null })).not.toContain(MARKER);
    expect(bodies).toEqual([]);
  });

  test("a wrong login of the owner is not sent for a list either", async () => {
    const owner = { id: 1, login: `${MARKER}" ) { x }` };
    const error = await failureOf(readActivity(gateway, { ...target, owner, changedSince: null }));
    expect(error.code).toBe("invalid_request");
    expect(inspect(error, { depth: null })).not.toContain(MARKER);
    expect(bodies).toEqual([]);
  });
});

describe("the items of an author", () => {
  const read = (author: string) => readItemsOfAuthor(gateway, { ...target, author });
  const queries = () => fake.control.requests({ kind: "issue_list" }).map(({ query }) => query);

  test("gives the oldest ones in every state, with one request", async () => {
    put(
      { title: "Of another", author: "two" },
      { title: "Closed", author: "one", state: "closed" },
      { kind: "pull", title: "Merged", author: "one", state: "merged" },
      { kind: "pull", title: "Refused", author: "one", state: "closed" },
    );

    expect(await read("one")).toEqual([
      { kind: "issue", number: 2, openedAt: new Date(OPENED), isMerged: false },
      { kind: "pull_request", number: 3, openedAt: new Date(OPENED), isMerged: true },
      { kind: "pull_request", number: 4, openedAt: new Date(OPENED), isMerged: false },
    ]);
    expect(queries()).toEqual([
      { creator: "one", state: "all", sort: "created", direction: "asc", per_page: "100" },
    ]);
  });

  test("an author with more than 100 items causes one request", async () => {
    put(...Array.from({ length: 101 }, () => ({ title: "One of many", author: "one" })));
    expect(await read("one")).toHaveLength(100);
    expect(queries()).toHaveLength(1);
  });

  test("a refused search is unknown, and not the same as no items", async () => {
    expect(await read("nobody")).toEqual([]);
    fake.control.addFault({
      match: { kind: "issue_list" },
      effect: { type: "answer", status: 422, body: { message: MARKER } },
      times: 1,
    });
    expect(await read("one")).toBeNull();
    expect(lines.join()).not.toContain(MARKER);
  });

  test("any other failure is one", async () => {
    fake.control.addFault({
      match: { kind: "issue_list" },
      effect: { type: "answer", status: 410 },
    });
    expect(await failureOf(read("one"))).toMatchObject({ code: "refused", status: 410 });
  });

  test("a login of another form is not sent", async () => {
    for (const author of ["*", "", "one is:open", "a".repeat(101), "one,two"]) {
      expect((await failureOf(read(author))).code).toBe("invalid_request");
    }
    expect(queries()).toEqual([]);
    expect(await read("helper[bot]")).toEqual([]);
  });

  test("the earlier ones of an item are those that were opened before it", () => {
    const at = (time: string, number: number, isMerged = false) =>
      ({ kind: "pull_request", number, openedAt: new Date(time), isMerged }) as const;
    // A moved issue keeps its time and gets a new number.
    const items = [at("2026-11-01T10:00:00Z", 9, true), at(OPENED, 2), at(OPENED, 4)];

    const earlier = earlierItemsOf(items, at(OPENED, 4));

    expect(earlier).toEqual([
      { kind: "pull_request", isMerged: true },
      { kind: "pull_request", isMerged: false },
    ]);
    expect(earlierItemsOf(items, at("2026-10-01T10:00:00Z", 1))).toEqual([]);
    expect(earlierItemsOf(null, at(OPENED, 4))).toBeNull();
  });
});
