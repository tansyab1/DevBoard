import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, test } from "vitest";
import { z } from "zod";
import type { GithubGateway, RestRequest } from "../gateway";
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
    const read = await readItems(
      gatewayWith([{ ...first("issues"), pull_request: undefined, ...change }]),
      open,
    );
    return read.issues[0];
  };
  const readFacts = async (change: Json) => {
    const body = { ...(fixture("repository") as Json), ...change };
    const read = await readRepository(gatewayWith(body), { ...target, repositoryId: 1296269 });
    return read.isChanged ? read.data : undefined;
  };

  test("PostgreSQL cannot store the character 0, so it is replaced", async () => {
    expect(await readIssue({ title: "a\0b" })).toMatchObject({ title: "a\uFFFDb" });
  });

  test("a pull request that is null means an issue", async () => {
    expect(await readIssue({ pull_request: null, user: undefined })).toMatchObject({
      kind: "issue",
      author: null,
    });
  });

  test.each([
    "javascript:alert(1)",
    "http://github.com/a/b/issues/1",
    "https://github.com.evil.example/a",
    "https://evil@github.com/a",
    "no address",
    `https://github.com/${"a".repeat(2_048)}`,
  ])("a link is only taken to a page of GitHub: %s", async (address) => {
    expect(await readIssue({ html_url: address })).toMatchObject({ url: null });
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
    { stargazers_count: -1 },
  ])("a repository with a wrong field is refused", async (change) => {
    await expect(readFacts(change)).rejects.toBeInstanceOf(z.ZodError);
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

  test("the signal and the choice about retries reach every request", async () => {
    const { signal } = new AbortController();
    const gateway = gatewayWith([issue], [issue]);
    await readItems(gateway, { ...open, signal, mayRetry: false });
    expect(gateway.sent).toHaveLength(2);
    for (const request of gateway.sent) expect(request).toMatchObject({ signal, mayRetry: false });
  });
});
