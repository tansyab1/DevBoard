import { afterEach, beforeEach, describe, expect, test } from "vitest";

import { OWNER } from "./app";
import { startFakeGithub, type FakeGithub } from "./server";

const NAME = `${OWNER.login}/first-app`;
const REPOSITORY = `/repos/${NAME}`;
const CONTRIBUTOR = "demo-contributor";

let fake: FakeGithub;

beforeEach(async () => {
  fake = await startFakeGithub();
  fake.control.setClock({ at: "2026-12-03T10:00:00Z" });
});
afterEach(() => fake.close());

const callApi = (path: string, headers: Record<string, string> = {}) =>
  fetch(new URL(path, fake.urls.api), {
    headers: { authorization: `Bearer ${fake.installationToken()}`, ...headers },
  });
const read = async <T = Record<string, unknown>[]>(path: string) =>
  (await (await callApi(path)).json()) as T;
const numbers = async (search: string) =>
  (await read<{ number: number }[]>(`${REPOSITORY}/issues${search}`)).map(({ number }) => number);

describe("issues", () => {
  beforeEach(() => {
    fake.control.putContent({
      repository: NAME,
      items: [
        { title: "Old", author: CONTRIBUTOR, createdAt: "2026-11-01T00:00:00Z" },
        { title: "Closed", author: "other", state: "closed", createdAt: "2026-11-02T00:00:00Z" },
        {
          kind: "pull",
          title: "Change",
          author: CONTRIBUTOR,
          draft: true,
          createdAt: "2026-11-03T00:00:00Z",
        },
        {
          kind: "pull",
          title: "Merged",
          author: null,
          state: "merged",
          createdAt: "2026-11-04T00:00:00Z",
        },
      ],
    });
  });

  test("lists issues and pull requests, open ones by default, newest first", async () => {
    expect(await numbers("")).toEqual([3, 1]);
    expect(await numbers("?state=all")).toEqual([4, 3, 2, 1]);
    expect(await numbers("?state=closed&direction=asc")).toEqual([2, 4]);
  });

  test("only pull requests have the key pull_request", async () => {
    const [merged, change, closed, old] = await read(`${REPOSITORY}/issues?state=all`);

    expect(merged).toMatchObject({
      state: "closed",
      user: null,
      draft: false,
      pull_request: { merged_at: "2026-11-04T00:00:00Z" },
    });
    expect(change).toMatchObject({ state: "open", draft: true, pull_request: { merged_at: null } });
    expect(closed).toMatchObject({ state: "closed", state_reason: "completed" });
    expect(old).not.toHaveProperty("pull_request");
    expect(old).toMatchObject({
      title: "Old",
      user: { login: CONTRIBUTOR, type: "User" },
      html_url: `${fake.urls.web}/${NAME}/issues/1`,
      author_association: "NONE",
      closed_at: null,
    });
  });

  test("the count of the repository includes pull requests", async () => {
    expect(await read(REPOSITORY)).toMatchObject({ open_issues_count: 2 });
  });

  test("a comment, a review and a change move an item to the top of the newest updates", async () => {
    const newest = async () => (await numbers("?state=all&sort=updated&per_page=1"))[0];
    fake.control.addComment({ repository: NAME, number: 1, author: OWNER.login });
    expect(await newest()).toBe(1);
    fake.control.advanceClock({ ms: 1_000 });
    fake.control.addReview({ repository: NAME, number: 3, author: OWNER.login });
    expect(await newest()).toBe(3);
    fake.control.advanceClock({ ms: 1_000 });
    fake.control.putItem({ repository: NAME, number: 2, state: "open" });

    expect(await newest()).toBe(2);
    expect(await numbers("?sort=comments")).toEqual([1, 3, 2]);
    expect((await read(`${REPOSITORY}/issues?creator=demo-contributor`)).at(-1)).toMatchObject({
      comments: 1,
    });
  });

  test("a probe answers 304 until an item changes", async () => {
    const path = `${REPOSITORY}/issues?state=all&sort=updated&direction=desc&per_page=1`;
    const etag = (await callApi(path)).headers.get("etag") ?? "";

    expect((await callApi(path, { "if-none-match": etag })).status).toBe(304);
    fake.control.addComment({ repository: NAME, number: 1, author: "other" });
    expect((await callApi(path, { "if-none-match": etag })).status).toBe(200);
  });

  test("filters by creator, time, label and milestone", async () => {
    fake.control.putItem({ repository: NAME, number: 1, labels: ["bug", "ui"], milestone: 5 });

    expect(await numbers("?state=all&creator=DEMO-contributor&sort=created&direction=asc")).toEqual(
      [1, 3],
    );
    expect(await numbers("?state=all&since=2026-11-03T00:00:00Z")).toEqual([4, 3, 1]);
    expect(await numbers("?labels=bug,ui")).toEqual([1]);
    expect(await numbers("?labels=bug,other")).toEqual([]);
    expect(await numbers("?milestone=5")).toEqual([1]);
    expect(await numbers("?milestone=none")).toEqual([3]);
    expect(await numbers("?milestone=*")).toEqual([1]);
  });

  test("follows pages", async () => {
    const response = await callApi(`${REPOSITORY}/issues?state=all&per_page=3`);

    expect(await response.json()).toHaveLength(3);
    expect(response.headers.get("link")).toContain('rel="next"');
  });

  test("a wrong parameter answers 422, and one that the fake lacks 501", async () => {
    for (const search of ["?state=done", "?sort=x", "?direction=up", "?since=yesterday"]) {
      expect((await callApi(`${REPOSITORY}/issues${search}`)).status).toBe(422);
    }
    expect((await callApi(`${REPOSITORY}/issues?assignee=x`)).status).toBe(501);
  });

  test("an app is a bot, and the owner and contributors have their association", async () => {
    fake.control.putContent({
      repository: NAME,
      contributors: [{ login: CONTRIBUTOR, contributions: 3 }],
      items: ["renovate[bot]", OWNER.login, CONTRIBUTOR].map((author) => ({ title: "x", author })),
    });

    expect(await read(`${REPOSITORY}/issues?direction=asc`)).toMatchObject([
      { user: { login: "renovate[bot]", type: "Bot" }, author_association: "NONE" },
      { user: { id: OWNER.id }, author_association: "OWNER" },
      { author_association: "CONTRIBUTOR" },
    ]);
  });

  test("a change of what does not exist is an error", () => {
    expect(() => fake.control.putItem({ repository: "a/b", title: "x" })).toThrow("a/b");
    expect(() => fake.control.addComment({ repository: NAME, number: 99, author: "x" })).toThrow(
      "99",
    );
    expect(() => fake.control.addReview({ repository: NAME, number: 1, author: "x" })).toThrow(
      "pull request",
    );
    expect(() =>
      fake.control.putContent({ repository: NAME, items: [{ title: "x", state: "merged" }] }),
    ).toThrow("merged");
    expect(() =>
      fake.control.putContent({
        repository: NAME,
        items: [
          { number: 1, title: "x" },
          { number: 1, title: "y" },
        ],
      }),
    ).toThrow("number");
  });
});

describe("releases", () => {
  test("lists the newest first, and no draft", async () => {
    fake.control.putContent({
      repository: NAME,
      releases: [
        { tag: "v1.0.0", createdAt: "2026-10-01T00:00:00Z", body: "First" },
        { tag: "v2.0.0-rc.1", createdAt: "2026-11-01T00:00:00Z", prerelease: true, author: null },
        { tag: "v3", createdAt: "2026-12-01T00:00:00Z", draft: true },
      ],
    });

    expect(await read(`${REPOSITORY}/releases?per_page=10`)).toMatchObject([
      { tag_name: "v2.0.0-rc.1", prerelease: true, author: null },
      {
        tag_name: "v1.0.0",
        name: "v1.0.0",
        body: "First",
        draft: false,
        published_at: "2026-10-01T00:00:00Z",
        author: { login: OWNER.login },
        html_url: `${fake.urls.web}/${NAME}/releases/tag/v1.0.0`,
        assets: [],
      },
    ]);
  });
});

describe("milestones", () => {
  test("counts its issues and pull requests, sorted by due date", async () => {
    fake.control.putContent({
      repository: NAME,
      milestones: [
        { title: "No date" },
        { title: "Later", dueOn: "2027-02-01T00:00:00Z" },
        { title: "Soon", dueOn: "2027-01-01T00:00:00Z", description: "x" },
        { title: "Done", state: "closed", closedAt: "2026-11-01T00:00:00Z" },
      ],
      items: [
        { title: "a", milestone: 3 },
        ...["b", "c", "d"].map((title) => ({ title, milestone: 3, state: "closed" as const })),
      ],
    });
    const open = await read(`${REPOSITORY}/milestones?state=open&per_page=100`);

    expect(open.map(({ title }) => title)).toEqual(["Soon", "Later", "No date"]);
    expect(open[0]).toMatchObject({
      number: 3,
      open_issues: 1,
      closed_issues: 3,
      due_on: "2027-01-01T00:00:00Z",
      closed_at: null,
    });
    expect(await read(`${REPOSITORY}/milestones?state=closed`)).toHaveLength(1);
    expect(
      (await read(`${REPOSITORY}/milestones?sort=completeness&direction=desc`))[0],
    ).toMatchObject({ title: "Soon" });
    fake.control.putItem({ repository: NAME, number: 1, state: "closed" });
    expect((await read(`${REPOSITORY}/milestones`))[0]).toMatchObject({ closed_issues: 4 });
  });
});

describe("files", () => {
  const text = "# Roadmap\nVers la fin — 計画\n".repeat(5);

  test("a blob has the hash of Git and the content in Base64", async () => {
    fake.control.putContent({ repository: NAME, commits: 1, files: { "a.txt": "hello\n" } });
    // `printf 'hello\n' | git hash-object --stdin`
    const sha = "ce013625030ba8dba906f756967f9e9ca394464a";

    expect(fake.control.files({ repository: NAME })).toEqual([{ path: "a.txt", sha, size: 6 }]);
    expect(await read(`${REPOSITORY}/git/blobs/${sha}`)).toMatchObject({
      sha,
      size: 6,
      encoding: "base64",
      content: "aGVsbG8K\n",
      url: `${fake.urls.api}${REPOSITORY}/git/blobs/${sha}`,
    });
  });

  test("a push replaces and removes files, moves the branch, and keeps old blobs", async () => {
    fake.control.putContent({
      repository: NAME,
      commits: 4,
      files: { "ROADMAP.md": text, "old.md": "x" },
    });
    const [old] = fake.control.files({ repository: NAME });
    fake.control.push({ repository: NAME, files: { "ROADMAP.md": "new", "old.md": null } });
    const files = fake.control.files({ repository: NAME });
    const body = await read<{ content: string }>(`${REPOSITORY}/git/blobs/${old?.sha}`);

    expect(files).toMatchObject([{ path: "ROADMAP.md", size: 3 }]);
    expect(files[0]?.sha).not.toBe(old?.sha);
    expect(Buffer.from(body.content, "base64").toString()).toBe(text);
    expect(await read(REPOSITORY)).toMatchObject({
      pushed_at: expect.stringMatching(/^2026-12-03T10:00:\d\dZ$/) as string,
    });
  });

  test("a blob comes raw if that is asked for", async () => {
    fake.control.putContent({ repository: NAME, commits: 1, files: { "a.md": text } });
    const [file] = fake.control.files({ repository: NAME });
    const response = await callApi(`${REPOSITORY}/git/blobs/${file?.sha}`, {
      accept: "application/vnd.github.raw+json",
    });

    expect(response.headers.get("content-type")).toContain("application/vnd.github.raw+json");
    expect(await response.text()).toBe(text);
  });

  test("an unknown hash answers 404, and a text that is none 422", async () => {
    expect((await callApi(`${REPOSITORY}/git/blobs/${"0".repeat(40)}`)).status).toBe(404);
    expect((await callApi(`${REPOSITORY}/git/blobs/nothing`)).status).toBe(422);
  });

  test("contents give a file at its path, without the content above 1 MB", async () => {
    fake.control.putContent({
      repository: NAME,
      commits: 1,
      files: { "docs/product/prd.md": text, "big.md": "x".repeat(1_048_577) },
    });

    expect(await read(`${REPOSITORY}/contents/docs/product/prd.md`)).toMatchObject({
      type: "file",
      name: "prd.md",
      path: "docs/product/prd.md",
      encoding: "base64",
    });
    expect(await read(`${REPOSITORY}/contents/big.md`)).toMatchObject({
      encoding: "none",
      content: "",
      size: 1_048_577,
    });
    expect((await callApi(`${REPOSITORY}/contents/docs`)).status).toBe(404);
  });
});

describe("contributors", () => {
  test("sorts by contributions, and links only the first 500", async () => {
    fake.control.putContent({
      repository: NAME,
      commits: 9,
      contributors: Array.from({ length: 501 }, (_, index) => ({
        login: `person-${index}`,
        contributions: index + 1,
      })),
    });
    const first = await read(`${REPOSITORY}/contributors?per_page=100`);
    const last = await callApi(`${REPOSITORY}/contributors?per_page=100&page=5`);
    const anonymous = await read(`${REPOSITORY}/contributors?per_page=100&page=6&anon=1`);

    expect(first[0]).toMatchObject({ login: "person-500", contributions: 501, type: "User" });
    expect(await last.json()).toHaveLength(100);
    expect(last.headers.get("link")).not.toContain('rel="next"');
    expect(anonymous).toEqual([
      { type: "Anonymous", name: "person-0", email: "person-0@example.invalid", contributions: 1 },
    ]);
  });

  test("an empty repository answers 204", async () => {
    expect((await callApi(`${REPOSITORY}/contributors`)).status).toBe(204);
  });
});

test("a private repository needs the permission of each endpoint", async () => {
  fake.control.putRepository({ name: "secret-app", private: true });
  const path = `/repos/${OWNER.login}/secret-app`;
  const token = fake.installationToken({ permissions: { metadata: "read" } });
  const statuses = await Promise.all(
    ["issues", "releases", "milestones", "contents/a", "stargazers/count"].map(
      async (part) =>
        (await callApi(`${path}/${part}`, { authorization: `Bearer ${token}` })).status,
    ),
  );

  expect(statuses).toEqual([403, 403, 403, 403, 200]);
});
