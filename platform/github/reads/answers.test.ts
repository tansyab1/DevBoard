import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, test } from "vitest";
import { z } from "zod";
import { githubPage } from "@/lib/github-addresses";
import { OutboundError } from "@/platform/http/outbound";
import { MAX_SOURCE_BYTES } from "@/platform/markdown";
import { GatewayError, type GithubGateway, type RestRequest } from "../gateway";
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

/*
 * The answers in `fixtures/` are the examples of GitHub's OpenAPI description, version 2026-03-10:
 * https://github.com/github/rest-api-description. Nobody has called the real API for them. Left out are
 * the related repositories (`parent`, `source`, `template_repository`) and the organisation, and the
 * example of a `temp_clone_token` is replaced.
 */
type Json = Record<string, unknown>;
const fixture = (name: string): unknown =>
  JSON.parse(readFileSync(join(import.meta.dirname, "fixtures", `${name}.json`), "utf8"));
const first = (name: string) => (fixture(name) as Json[])[0] ?? {};

const VALIDATOR = { etag: '"tag"', lastModified: null };
/** Gives these answers, one page each, and checks them as the real gateway does. */
function gatewayWith(...pages: unknown[]): GithubGateway & { sent: RestRequest[] } {
  const sent: RestRequest[] = [];
  const rest = (request: RestRequest) => {
    const data = request.schema.parse(pages[sent.length]);
    sent.push(request);
    const nextPage = sent.length < pages.length ? { page: String(sent.length + 1) } : null;
    return Promise.resolve({ isChanged: true, data, validator: VALIDATOR, nextPage });
  };
  return { rest, graphql: () => Promise.reject(new Error("not used")), sent } as never;
}

const repository = { owner: "octocat", name: "Hello-World" };
const target = { repository, purpose: "scheduled" } as const;
const open = { ...target, state: "open" } as const;

describe("the documented answers", () => {
  test("a repository", async () => {
    const gateway = gatewayWith(fixture("repository"));
    const read = await readRepository(gateway, { ...target, repositoryId: 1296269 });
    expect(read).toEqual({
      isChanged: true,
      validator: VALIDATOR,
      // Nothing else, such as `temp_clone_token` (ADR-0006).
      data: {
        id: 1296269,
        owner: "octocat",
        name: "Hello-World",
        isPrivate: false,
        isFork: false,
        isArchived: false,
        description: "This your first repo!",
        topics: ["octocat", "atom", "electron", "api"],
        licence: "MIT",
        homepageUrl: "https://github.com/",
        stars: 80,
        forks: 9,
        pushedAt: new Date("2011-01-26T19:06:43Z"),
      },
    });
  });

  test("issues and pull requests", async () => {
    const read = await readItems(gatewayWith(fixture("issues")), open);
    expect(read.issues).toEqual([]);
    expect(read.pullRequests).toMatchObject([
      {
        number: 1347,
        title: "Found a bug",
        // The picture of the example is not on the host of ADR-0006.
        author: { login: "octocat", id: 1, avatarUrl: null, isBot: false },
        isDraft: false,
        mergedAt: null,
      },
    ]);
    const probe = await readNewestItem(gatewayWith(fixture("issues")), target);
    expect(probe).toMatchObject({ data: { number: 1347 } });
  });

  test("releases", async () => {
    expect(await readReleases(gatewayWith(fixture("releases")), target)).toMatchObject({
      data: [{ id: 1, tag: "v1.0.0", notes: "Description of the release" }],
    });
  });

  test("milestones", async () => {
    expect(await readMilestones(gatewayWith(fixture("milestones")), target)).toMatchObject({
      data: [{ number: 1, title: "v1.0", openIssues: 4, closedIssues: 8 }],
    });
  });

  test("a blob", async () => {
    const { sha, size } = fixture("blob") as { sha: string; size: number };
    const read = readBlob(gatewayWith(fixture("blob")), { ...target, sha, byteSize: size });
    expect(await read).toEqual({ isTooLarge: false, text: "Content of the blob" });
  });

  test("contributors", async () => {
    expect(await readContributors(gatewayWith(fixture("contributors")), target)).toEqual({
      contributors: [{ id: 1, login: "octocat", avatarUrl: null, isBot: false, contributions: 32 }],
      isComplete: true,
    });
  });

  test("the repositories of an installation", async () => {
    const gateway = gatewayWith(fixture("installation-repositories"));
    expect(await readInstallationRepositories(gateway, { purpose: "reconcile" })).toMatchObject({
      repositories: [{ id: 1296269, owner: "octocat", name: "Hello-World" }],
      isComplete: true,
    });
  });
});

describe("texts and addresses of strangers", () => {
  const readIssue = async (change: Json) => {
    const body = { ...first("issues"), pull_request: undefined, ...change };
    const read = await readItems(gatewayWith([body]), open);
    return [...read.issues, ...read.pullRequests][0];
  };
  const readRelease = async (change: Json) => {
    const read = await readReleases(gatewayWith([{ ...first("releases"), ...change }]), target);
    return read.isChanged ? read.data[0] : undefined;
  };
  const readFacts = async (change: Json) => {
    const body = { ...(fixture("repository") as Json), ...change };
    const read = await readRepository(gatewayWith(body), { ...target, repositoryId: 1296269 });
    return read.isChanged ? read.data : undefined;
  };

  test("PostgreSQL cannot store the character 0, so it is replaced", async () => {
    expect(await readIssue({ title: "a\0b" })).toMatchObject({ title: "a\uFFFDb" });
    expect(await readFacts({ description: "a\0b", topics: ["a\0b"] })).toMatchObject({
      description: "a\uFFFDb",
      topics: ["a\uFFFDb"],
    });
    expect(await readRelease({ tag_name: "a\0b", body: "a\0b" })).toMatchObject({
      tag: "a\uFFFDb",
      notes: "a\uFFFDb",
    });
  });

  test("the limit of 1 MB is that of the text that is stored", async () => {
    // One byte becomes three.
    const grown = `${"x".repeat(MAX_SOURCE_BYTES - 2)}\0`;
    expect(await readRelease({ body: grown })).toMatchObject({
      notes: null,
      areNotesTooLarge: true,
    });
    expect(await readRelease({ body: grown.slice(1) })).toMatchObject({ areNotesTooLarge: false });

    const sha = "a".repeat(40);
    const file = (text: string) => {
      const bytes = Buffer.from(text);
      const blob = { sha, size: bytes.length, encoding: "base64" };
      const gateway = gatewayWith({ ...blob, content: bytes.toString("base64") });
      return readBlob(gateway, { ...target, sha, byteSize: bytes.length });
    };
    expect(await file(grown)).toEqual({ isTooLarge: true });
    expect(await file(grown.slice(1))).toMatchObject({ isTooLarge: false });
  });

  test("a pull request that is null means an issue", async () => {
    expect(await readIssue({ pull_request: null, user: undefined })).toMatchObject({
      kind: "issue",
      author: null,
    });
  });

  const FOREIGN = [
    "javascript:alert(1)",
    "http://github.com/a/b/issues/1",
    "https://github.com.evil.example/a",
    "https://evil@github.com/a",
    "no address",
    "",
    `https://github.com/${"a".repeat(2_048)}`,
  ];
  test.each(FOREIGN)("an address that is none of GitHub is replaced: %s", async (address) => {
    const own = "https://github.com/octocat/Hello-World";
    const change = { html_url: address };
    expect(await readIssue(change)).toMatchObject({ url: `${own}/issues/1347` });
    expect(await readIssue({ ...change, pull_request: {} })).toMatchObject({
      url: `${own}/pull/1347`,
    });
    expect(await readRelease(change)).toMatchObject({ url: `${own}/releases/tag/v1.0.0` });
    const milestones = gatewayWith([{ ...first("milestones"), ...change }]);
    expect(await readMilestones(milestones, target)).toMatchObject({
      data: [{ url: `${own}/milestone/1` }],
    });
  });

  test("an address of GitHub is taken as it is", async () => {
    const url = "https://github.com/octocat/renamed/issues/1347";
    expect(await readIssue({ html_url: url })).toMatchObject({ url });
  });

  test.each([
    ["@scope/app@1.0", "%40scope%2Fapp%401.0"],
    ["v1?a=b#c", "v1%3Fa%3Db%23c"],
    ["\\\\evil.example", "%5C%5Cevil.example"],
    ["日本", "%E6%97%A5%E6%9C%AC"],
    ["\uD800", "%EF%BF%BD"],
  ])("a tag cannot lead the replaced address away: %j", async (tag, encoded) => {
    const release = await readRelease({ tag_name: tag, html_url: "" });
    const url = release?.url ?? "";
    expect(url).toBe(`https://github.com/octocat/Hello-World/releases/tag/${encoded}`);
    expect(githubPage(url)).toBe(url);
  });

  test("a bot is known by its type or its name", async () => {
    const user = first("issues").user as Json;
    const isBot = async (change: Json) =>
      (await readIssue({ user: { ...user, ...change } }))?.author?.isBot;
    expect(await isBot({ type: "Bot" })).toBe(true);
    expect(await isBot({ login: "helper[bot]" })).toBe(true);
    expect(await isBot({ type: "Organization" })).toBe(false);
  });

  test.each([
    ["https://example.com/a", "https://example.com/a"],
    ["http://example.com", "http://example.com/"],
    ["", null],
    [null, null],
    [undefined, null],
    ["example.com", null],
    ["javascript:alert(1)", null],
    ["data:text/html,x", null],
    ["https://user@example.com", null],
    ["https://:secret@example.com", null],
    [`https://example.com/${"a".repeat(2_048)}`, null],
  ])("the homepage %s becomes %s", async (homepage, homepageUrl) => {
    expect(await readFacts({ homepage })).toMatchObject({ homepageUrl });
  });

  test("missing facts are empty", async () => {
    const change = { license: null, topics: undefined, pushed_at: null, description: null };
    expect(await readFacts(change)).toMatchObject({
      licence: null,
      topics: [],
      pushedAt: null,
      description: null,
    });
    expect(await readFacts({ license: { spdx_id: "NOASSERTION" } })).toMatchObject({
      licence: null,
    });
  });

  test.each<[string, Json]>([
    ["title", { title: "a".repeat(1_025) }],
    ["title", { title: 7 }],
    ["number", { number: 0 }],
    ["number", { number: 2 ** 31 }],
    ["state", { state: "unknown" }],
    ["time", { updated_at: "yesterday" }],
    ["login", { user: { id: 1, login: "../x", avatar_url: "", type: "User" } }],
  ])("an item with a wrong %s is refused", async (_name, change) => {
    await expect(readIssue(change)).rejects.toBeInstanceOf(z.ZodError);
  });

  test.each<Json>([
    { name: ".." },
    { name: "a/b" },
    { name: "a".repeat(101) },
    { owner: { login: "a/b" } },
    { description: "a".repeat(10_001) },
    { topics: Array.from({ length: 101 }, () => "a") },
    { private: "no" },
    { fork: undefined },
    { fork: null },
    { stargazers_count: -1 },
  ])("a repository with a wrong field is refused", async (change) => {
    await expect(readFacts(change)).rejects.toBeInstanceOf(z.ZodError);
  });

  test("releases are given newest first, in whatever order they arrive", async () => {
    const release = first("releases");
    const published = [3, 1, 4, 2].map((day) => ({
      ...release,
      id: day,
      published_at: `2026-12-0${day}T10:00:00Z`,
    }));
    const read = await readReleases(gatewayWith(published), target);
    expect(read.isChanged && read.data.map(({ id }) => id)).toEqual([4, 3, 2, 1]);
  });

  test("a release without a date of publication is none", async () => {
    const release = first("releases");
    const read = readReleases(
      gatewayWith([
        { ...release, id: 1, draft: true },
        { ...release, id: 2, published_at: null },
        { ...release, id: 3, body: undefined },
      ]),
      target,
    );
    expect(await read).toMatchObject({ data: [{ id: 3, notes: null, areNotesTooLarge: false }] });
  });

  test.each<Json>([
    { sha: "1".repeat(40) },
    { size: 18 },
    { encoding: "none" },
    { content: "" },
    { content: 1 },
  ])("a blob that is not the wanted one is refused", async (change) => {
    const blob = fixture("blob") as { sha: string; size: number };
    const file = { ...target, sha: blob.sha, byteSize: blob.size };
    await expect(readBlob(gatewayWith({ ...blob, ...change }), file)).rejects.toBeInstanceOf(
      z.ZodError,
    );
  });

  test("a file may have a mark at its start, bytes that are no text, and a SHA-256", async () => {
    const bytes = Buffer.from([0xef, 0xbb, 0xbf, 0x61, 0x00, 0xff]);
    const sha = "a".repeat(64);
    const blob = { sha, size: 6, encoding: "base64", content: bytes.toString("base64") };
    const read = readBlob(gatewayWith(blob), { ...target, sha, byteSize: 6 });
    expect(await read).toEqual({ isTooLarge: false, text: "a\uFFFD\uFFFD" });
  });
});

describe("pages", () => {
  const issue = first("issues");

  test("an item that moves to the next page during the read is there once, as it was read last", async () => {
    const gateway = gatewayWith(
      [
        { ...issue, id: 1, number: 1, title: "before" },
        { ...issue, id: 2, number: 2 },
      ],
      [{ ...issue, id: 1, number: 1, title: "after" }],
    );
    const { pullRequests } = await readItems(gateway, open);
    expect(pullRequests.map(({ number, title }) => [number, title])).toEqual([
      [1, "after"],
      [2, "Found a bug"],
    ]);
  });

  test("a next page that was read before ends the read with an error", async () => {
    const gateway = gatewayWith([issue]);
    let count = 0;
    const circle = {
      ...gateway,
      rest: () =>
        Promise.resolve({
          isChanged: true,
          data: { items: [] },
          validator: VALIDATOR,
          nextPage: { page: String((++count % 2) + 1) },
        }),
    } as unknown as GithubGateway;
    await expect(readItems(circle, open)).rejects.toMatchObject({ code: "invalid_response" });
    expect(count).toBeLessThan(4);
  });

  test.each([
    [[2, 2], true],
    [[2, 3], false],
    [[3, 2], false],
    [[3, 3], false],
    [[1, 1], false],
  ])("two repositories on pages that count %j: complete is %s", async (totals, isComplete) => {
    const body = fixture("repository") as Json;
    const pages = totals.map((total_count, index) => ({
      total_count,
      repositories: [{ ...body, id: index + 1 }],
    }));
    const read = readInstallationRepositories(gatewayWith(...pages), { purpose: "reconcile" });
    expect((await read).isComplete).toBe(isComplete);
  });

  test.each([
    [[2, 2], true],
    [[2, 3], false],
    [[3, 2], false],
  ])("two parts of a page that count %j: complete is %s", async (totals, isComplete) => {
    const body = fixture("repository") as Json;
    const rest = ({ schema, parameters = {} }: RestRequest) => {
      if (parameters.per_page === 100) {
        const cause = new OutboundError("too_large", "api.github.com");
        return Promise.reject(new GatewayError("invalid_response", { cause }));
      }
      const page = Number(parameters.page ?? 1);
      const data = schema.parse({
        total_count: totals[page - 1],
        repositories: [{ ...body, id: page }],
      });
      const nextPage = page < totals.length ? { page: String(page + 1) } : null;
      return Promise.resolve({ isChanged: true, data, validator: VALIDATOR, nextPage });
    };
    const gateway = { rest } as unknown as GithubGateway;
    const read = await readInstallationRepositories(gateway, { purpose: "reconcile" });
    expect(read.repositories).toHaveLength(2);
    expect(read.isComplete).toBe(isComplete);
  });

  test("a release that is published while they are read one by one is not given twice", async () => {
    const release = (number: number) => ({
      ...first("releases"),
      id: number,
      tag_name: `v${number}`,
      published_at: `2026-12-${String(number).padStart(2, "0")}T10:00:00Z`,
    });
    const numbers = [11, 10, 9, 8, 7, 6, 5, 4, 3, 2, 1];
    const rest = ({ schema, parameters = {} }: RestRequest) => {
      if (parameters.per_page !== 1) {
        const cause = new OutboundError("too_large", "api.github.com");
        return Promise.reject(new GatewayError("invalid_response", { cause }));
      }
      const page = Number(parameters.page ?? 1);
      // After v9 was read, a new one moves all others back. So the next answer is v9 again.
      const listed = page > 3 ? [12, ...numbers] : numbers;
      const data = schema.parse(listed.slice(page - 1, page).map(release));
      const nextPage = { page: String(page + 1) };
      return Promise.resolve({ isChanged: true, data, validator: VALIDATOR, nextPage });
    };

    const read = await readReleases({ rest } as unknown as GithubGateway, target);

    expect(read.isChanged && read.data.map(({ tag }) => tag)).toEqual(
      [11, 10, 9, 8, 7, 6, 5, 4, 3].map((number) => `v${number}`),
    );
    // So the next sync reads the list again, and finds v12 and the tenth.
    expect(read).toMatchObject({ validator: { etag: null, lastModified: null } });
  });

  test("a chain of ever new pages ends with an error", async () => {
    let count = 0;
    const endless = {
      rest: () =>
        Promise.resolve({
          isChanged: true,
          data: { items: [] },
          validator: VALIDATOR,
          nextPage: { page: String(++count + 1) },
        }),
    } as unknown as GithubGateway;
    await expect(readItems(endless, open)).rejects.toMatchObject({ code: "invalid_response" });
    expect(count).toBe(500);
  });

  test("a short first page with a next one gives no validator", async () => {
    const milestone = first("milestones");
    const gateway = gatewayWith([milestone], [{ ...milestone, id: 2, number: 2 }]);
    expect(await readMilestones(gateway, target)).toMatchObject({
      data: [{ number: 1 }, { number: 2 }],
      validator: { etag: null, lastModified: null },
    });
  });

  /** The issues 1 to 25, by cursors as GitHub gives them for long lists. Only `limit` fit in an answer. */
  const byCursor = (limit: number, isWithPage: boolean) => {
    const sent: string[] = [];
    const rest = ({ schema, parameters = {} }: RestRequest) => {
      const { per_page: size, after = 0, page = 1 } = parameters;
      sent.push(`${Number(size)} after ${Number(after)}, page ${Number(page)}`);
      if (Number(size) > limit) {
        const cause = new OutboundError("too_large", "api.github.com");
        return Promise.reject(new GatewayError("invalid_response", { cause }));
      }
      const end = Math.min(25, Number(after) + Number(size));
      const items = Array.from({ length: end - Number(after) }, (_, index) => {
        const number = Number(after) + index + 1;
        return { ...issue, id: number, number };
      });
      const next = { after: String(end), ...(isWithPage && { page: String(Number(page) + 1) }) };
      const nextPage = end < 25 ? next : null;
      const data = schema.parse(items);
      return Promise.resolve({ isChanged: true, data, validator: VALIDATOR, nextPage });
    };
    return { sent, gateway: { rest } as unknown as GithubGateway };
  };

  test.each([true, false])(
    "cursors go on where the last answer ended (page: %s)",
    async (isWithPage) => {
      const { gateway, sent } = byCursor(10, isWithPage);
      const { pullRequests } = await readItems(gateway, open);
      expect(pullRequests.map(({ number }) => number)).toEqual(
        Array.from({ length: 25 }, (_, index) => index + 1),
      );
      const page = (number: number) => (isWithPage ? number : 1);
      expect(sent).toEqual([
        "100 after 0, page 1",
        "10 after 0, page 1",
        `10 after 10, page ${page(2)}`,
        `10 after 20, page ${page(3)}`,
      ]);
    },
  );

  test("items that are too large ten at a time are read one by one", async () => {
    const { gateway, sent } = byCursor(1, true);
    const { pullRequests } = await readItems(gateway, open);
    expect(pullRequests).toHaveLength(25);
    expect(sent.slice(0, 4)).toEqual([
      "100 after 0, page 1",
      "10 after 0, page 1",
      "1 after 0, page 1",
      "1 after 1, page 2",
    ]);
    // Back to ten, then one by one again.
    expect(sent.slice(12, 14)).toEqual(["10 after 10, page 2", "1 after 10, page 11"]);
  });

  test("one item that is too large fails the read", async () => {
    const { gateway, sent } = byCursor(0, true);
    await expect(readItems(gateway, open)).rejects.toMatchObject({ code: "invalid_response" });
    expect(sent).toHaveLength(3);
  });

  test("the signal and the choice about retries reach every request", async () => {
    const { signal } = new AbortController();
    const gateway = gatewayWith([issue], [issue]);
    await readItems(gateway, { ...open, signal, mayRetry: false });
    expect(gateway.sent).toHaveLength(2);
    for (const request of gateway.sent) expect(request).toMatchObject({ signal, mayRetry: false });
  });
});
