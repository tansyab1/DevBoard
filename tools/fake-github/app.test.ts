import { afterEach, beforeEach, describe, expect, test } from "vitest";

import { INSTALLATION_ID, OWNER, VISITOR } from "./app";
import { startFakeGithub, type FakeGithub } from "./server";

const HOUR = 3_600_000;
const READ_ONLY = {
  metadata: "read",
  contents: "read",
  issues: "read",
  pull_requests: "read",
} as const;

interface RepositoryBody {
  id: number;
  full_name: string;
  owner: { type: string };
  fork: boolean;
  archived: boolean;
}
interface RepositoryPage {
  total_count: number;
  repositories: RepositoryBody[];
}

let fake: FakeGithub;

beforeEach(async () => {
  fake = await startFakeGithub();
});
afterEach(() => fake.close());

const callApi = (path: string, token?: string, init: RequestInit = {}) =>
  fetch(new URL(path, fake.urls.api), {
    ...init,
    headers: {
      "x-github-api-version": "2026-03-10",
      ...(token && { authorization: `Bearer ${token}` }),
    },
  });

const requestToken = async (body?: unknown, id = INSTALLATION_ID) =>
  callApi(`/app/installations/${id}/access_tokens`, await fake.appJwt(), {
    method: "POST",
    ...(body !== undefined && { body: JSON.stringify(body) }),
  });

/** The addresses of the `link` header, by the name of the relation. */
const links = (response: Response) =>
  Object.fromEntries(
    [...(response.headers.get("link") ?? "").matchAll(/<([^>]+)>; rel="(\w+)"/g)].map(
      ([, url, name]) => [name, url],
    ),
  ) as Record<string, string | undefined>;

const repositories = (count: number) =>
  Array.from({ length: count }, (_, index) => ({ name: `app-${index + 1}` }));

async function listAll(token: string): Promise<RepositoryBody[]> {
  const found: RepositoryBody[] = [];
  let url: string | undefined = "/installation/repositories?per_page=100";
  while (url) {
    const response = await callApi(url, token);
    found.push(...((await response.json()) as RepositoryPage).repositories);
    url = links(response).next;
  }
  return found;
}

describe("App", () => {
  test("describes itself and its installations", async () => {
    const jwt = await fake.appJwt();
    const app = await callApi("/app", jwt);
    const list = await callApi("/app/installations", jwt);
    const one = await callApi(`/app/installations/${INSTALLATION_ID}`, jwt);

    expect(await app.json()).toMatchObject({
      id: Number(fake.credentials.appId),
      slug: fake.credentials.slug,
      permissions: READ_ONLY,
      installations_count: 1,
    });
    const installation = {
      id: INSTALLATION_ID,
      account: { id: OWNER.id, login: OWNER.login },
      target_type: "User",
      permissions: READ_ONLY,
      suspended_at: null,
    };
    expect(await list.json()).toMatchObject([installation]);
    expect(await one.json()).toMatchObject(installation);
  });

  test("an uninstalled App answers 404 while the App itself still answers", async () => {
    const token = fake.installationToken();
    fake.control.removeInstallation({ id: INSTALLATION_ID });
    const jwt = await fake.appJwt();

    expect((await callApi(`/app/installations/${INSTALLATION_ID}`, jwt)).status).toBe(404);
    expect((await callApi("/app", jwt)).status).toBe(200);
    expect((await requestToken()).status).toBe(404);
    expect((await callApi("/installation/repositories", token)).status).toBe(401);
  });

  test("a suspended installation says so and refuses its tokens", async () => {
    const token = fake.installationToken();
    fake.control.updateInstallation({ id: INSTALLATION_ID, suspended: true });
    const installation = await callApi(
      `/app/installations/${INSTALLATION_ID}`,
      await fake.appJwt(),
    );

    expect(await installation.json()).toMatchObject({
      suspended_at: expect.stringMatching(/Z$/) as string,
      suspended_by: { id: OWNER.id },
    });
    expect((await requestToken()).status).toBe(403);
    expect((await callApi("/installation/repositories", token)).status).toBe(403);
  });

  test("needs the JWT of the App", async () => {
    expect((await callApi("/app")).status).toBe(401);
    expect((await callApi("/app/installations", fake.installationToken())).status).toBe(401);
  });
});

describe("installation page", () => {
  const install = (path = `/apps/${fake.credentials.slug}/installations/new?state=abc`) =>
    fetch(new URL(path, fake.urls.web), { redirect: "manual" });

  test("installs the App for its owner and returns to the setup address", async () => {
    fake.control.removeInstallation({ id: INSTALLATION_ID });
    const response = await install();
    const location = new URL(response.headers.get("location") ?? "missing:");
    const list = (await (await callApi("/app/installations", await fake.appJwt())).json()) as {
      id: number;
      account: { id: number };
    }[];

    expect(response.status).toBe(302);
    expect(location.origin + location.pathname).toBe("http://localhost:3000/github/setup");
    expect(location.searchParams.get("state")).toBe("abc");
    expect(list).toHaveLength(1);
    expect(list[0]?.account.id).toBe(OWNER.id);
    expect(location.searchParams.get("installation_id")).toBe(String(list[0]?.id));
  });

  test("keeps an installation that exists", async () => {
    const location = new URL((await install()).headers.get("location") ?? "missing:");

    expect(location.searchParams.get("installation_id")).toBe(String(INSTALLATION_ID));
  });

  test("is closed to other accounts and other Apps", async () => {
    expect((await install("/apps/another-app/installations/new")).status).toBe(404);
    fake.control.signIn({ login: VISITOR.login });
    expect((await install()).status).toBe(404);
  });
});

describe("installation token", () => {
  test("a token expires after an hour", async () => {
    const answer = (await (await requestToken()).json()) as { token: string; expires_at: string };
    const age = new Date(answer.expires_at).getTime() - Date.now();

    expect(age).toBeGreaterThan(HOUR - 5_000);
    expect(age).toBeLessThanOrEqual(HOUR);

    fake.control.advanceClock({ ms: HOUR - 5_000 });
    expect((await callApi("/installation/repositories", answer.token)).status).toBe(200);
    fake.control.advanceClock({ ms: 5_000 });
    const expired = await callApi("/installation/repositories", answer.token);
    expect(expired.status).toBe(401);
    expect(await expired.json()).toMatchObject({ message: "Bad credentials", status: "401" });
  });

  test("holds the permissions that were asked for, or all that were granted", async () => {
    fake.control.updateInstallation({
      id: INSTALLATION_ID,
      permissions: { ...READ_ONLY, contents: "write" },
    });
    const narrow = await requestToken({ permissions: { metadata: "read", contents: "read" } });
    const all = await requestToken();

    expect(narrow.status).toBe(201);
    expect(await narrow.json()).toMatchObject({
      permissions: { metadata: "read", contents: "read" },
      repository_selection: "all",
    });
    expect(await all.json()).toMatchObject({ permissions: { contents: "write" } });
  });

  test("cannot hold more than was granted", async () => {
    expect((await requestToken({ permissions: { contents: "write" } })).status).toBe(422);
    expect((await requestToken({ permissions: { administration: "read" } })).status).toBe(422);
    expect((await requestToken({ repositories: ["unknown"] })).status).toBe(422);
    expect((await requestToken({ repository_ids: Array(501).fill(1) })).status).toBe(422);
    expect((await requestToken({ permissions: "all" })).status).toBe(422);
  });

  test("can be limited to repositories", async () => {
    fake.control.load({ repositories: repositories(3) });
    const answer = (await (await requestToken({ repositories: ["app-2"] })).json()) as {
      token: string;
      repositories: RepositoryBody[];
      repository_selection: string;
    };

    expect(answer.repository_selection).toBe("selected");
    expect(answer.repositories.map((item) => item.full_name)).toEqual([`${OWNER.login}/app-2`]);
    expect(await listAll(answer.token)).toHaveLength(1);
  });

  test("is long, because nothing may check its length, and can be revoked", async () => {
    const token = fake.installationToken();

    expect(token).toMatch(/^ghs_/);
    expect(token.length).toBeGreaterThan(100);
    expect((await callApi("/installation/token", token, { method: "DELETE" })).status).toBe(204);
    expect((await callApi("/installation/repositories", token)).status).toBe(401);
  });
});

describe("granted repositories", () => {
  test("are listed in pages with links", async () => {
    fake.control.load({ repositories: repositories(100) });
    const token = fake.installationToken();
    const first = await callApi("/installation/repositories", token);
    const third = await callApi("/installation/repositories?page=3", token);
    const page = (await first.json()) as RepositoryPage;

    expect(page.total_count).toBe(100);
    expect(page.repositories).toHaveLength(30);
    expect(links(first)).toEqual({
      next: `${fake.urls.api}/installation/repositories?page=2`,
      last: `${fake.urls.api}/installation/repositories?page=4`,
    });
    expect(Object.keys(links(third))).toEqual(["prev", "next", "last", "first"]);
    expect(new Set((await listAll(token)).map((item) => item.id)).size).toBe(100);
  });

  test("a page holds at most 100, and one page has no link header", async () => {
    fake.control.load({ repositories: repositories(101) });
    const token = fake.installationToken();
    const large = await callApi("/installation/repositories?per_page=500", token);
    const beyond = await callApi("/installation/repositories?per_page=100&page=9", token);

    expect(((await large.json()) as RepositoryPage).repositories).toHaveLength(100);
    expect(links(large).next).toContain("per_page=500&page=2");
    expect(((await beyond.json()) as RepositoryPage).repositories).toEqual([]);

    fake.control.load({ repositories: repositories(2) });
    const small = await callApi(
      "/installation/repositories?per_page=none&page=-1",
      fake.installationToken(),
    );
    expect(((await small.json()) as RepositoryPage).repositories).toHaveLength(2);
    expect(small.headers.has("link")).toBe(false);
  });

  test("show forks, archived repositories and organisation repositories", async () => {
    const { repositories: loaded } = fake.control.load({
      accounts: [OWNER, { id: 7001, login: "an-org", type: "Organization" }],
      repositories: [
        { name: "plain" },
        { name: "forked", fork: true },
        { name: "old", archived: true },
        { name: "team", owner: "an-org" },
      ],
    });
    fake.control.updateInstallation({
      id: INSTALLATION_ID,
      repositoryIds: loaded.map(({ id }) => id),
    });
    const list = await listAll(fake.installationToken());

    expect(list.map((item) => [item.fork, item.archived, item.owner.type])).toEqual([
      [false, false, "User"],
      [true, false, "User"],
      [false, true, "User"],
      [false, false, "Organization"],
    ]);
  });

  test("follow a later grant and a revoked one", async () => {
    const { repositories: loaded } = fake.control.load({ repositories: repositories(2) });
    const [first] = loaded.map(({ id }) => id);
    fake.control.updateInstallation({ id: INSTALLATION_ID, repositoryIds: [first ?? 0] });
    expect(await listAll(fake.installationToken())).toHaveLength(1);

    const added = fake.control.putRepository({ name: "later" });
    fake.control.updateInstallation({ id: INSTALLATION_ID, repositoryIds: [first ?? 0, added.id] });
    expect((await listAll(fake.installationToken())).map((item) => item.id)).toEqual([
      first,
      added.id,
    ]);
  });

  test("need an installation token", async () => {
    expect((await callApi("/installation/repositories")).status).toBe(401);
    expect((await callApi("/installation/repositories", await fake.appJwt())).status).toBe(403);
  });
});

describe("one repository", () => {
  const PATH = `/repos/${OWNER.login}/demo`;

  test("answers without regard to case", async () => {
    fake.control.load({ repositories: [{ name: "demo", stars: 12, private: true }] });
    const response = await callApi(
      PATH.toUpperCase().replace("/REPOS", "/repos"),
      fake.installationToken(),
    );

    expect(response.status).toBe(200);
    expect(response.headers.get("x-accepted-github-permissions")).toBe("metadata=read");
    expect(await response.json()).toMatchObject({
      full_name: `${OWNER.login}/demo`,
      stargazers_count: 12,
      visibility: "private",
      private: true,
    });
  });

  test("a renamed one answers 301 to an address with the same ID", async () => {
    const [demo] = fake.control.load({ repositories: [{ name: "demo" }] }).repositories;
    fake.control.updateRepository({ id: demo?.id ?? 0, name: "renamed" });
    const token = fake.installationToken();
    const moved = await callApi(PATH, token, { redirect: "manual" });
    const followed = await callApi(PATH, token);

    expect(moved.status).toBe(301);
    expect(moved.headers.get("location")).toBe(`${fake.urls.api}/repositories/${demo?.id}`);
    expect(await followed.json()).toMatchObject({
      id: demo?.id,
      full_name: `${OWNER.login}/renamed`,
    });
  });

  test("an old name can belong to another repository", async () => {
    const [demo] = fake.control.load({ repositories: [{ name: "demo" }] }).repositories;
    fake.control.updateRepository({ id: demo?.id ?? 0, name: "renamed" });
    const other = fake.control.putRepository({ name: "demo" });
    const response = await callApi(PATH, fake.installationToken());

    expect(response.redirected).toBe(false);
    expect(await response.json()).toMatchObject({ id: other.id });
  });

  test("a private one is hidden without access, a public one is not", async () => {
    const [hidden, open] = fake.control.load({
      repositories: [{ name: "hidden", private: true }, { name: "open" }],
    }).repositories;
    const token = fake.installationToken();
    const statuses = (credential?: string) =>
      Promise.all(
        [hidden, open].map(
          async (item) => (await callApi(`/repos/${OWNER.login}/${item?.name}`, credential)).status,
        ),
      );
    expect(await statuses(token)).toEqual([200, 200]);
    expect(await statuses()).toEqual([404, 200]);

    fake.control.updateInstallation({ id: INSTALLATION_ID, repositoryIds: [] });
    expect(await statuses(token)).toEqual([404, 200]);
    fake.control.removeRepository({ id: open?.id ?? 0 });
    expect(await statuses(token)).toEqual([404, 404]);
  });

  test("a private one needs the permission", async () => {
    fake.control.load({ repositories: [{ name: "demo", private: true }] });
    const token = fake.installationToken({ permissions: { issues: "read" } });

    expect((await callApi(PATH, token)).status).toBe(403);
  });
});

describe("loaded data", () => {
  test.each([
    ["an unknown owner", { repositories: [{ name: "a", owner: "nobody" }] }],
    ["the same name twice", { repositories: [{ name: "a" }, { name: "A" }] }],
    [
      "the same ID twice",
      {
        repositories: [
          { id: 5, name: "a" },
          { id: 5, name: "b" },
        ],
      },
    ],
  ])("refuses %s", (_name, data) => {
    expect(() => fake.control.load(data)).toThrow();
  });

  test("refuses changes of things that do not exist", () => {
    expect(() => fake.control.updateRepository({ id: 1, name: "x" })).toThrow("repository 1");
    expect(() => fake.control.updateInstallation({ id: 1 })).toThrow("installation 1");
    expect(() => fake.control.signIn({ login: "nobody" })).toThrow("nobody");
  });

  test("an account can be renamed and keeps its ID", async () => {
    fake.control.load({ accounts: [{ ...OWNER, login: "new-login" }, VISITOR], repositories: [] });
    const [installation] = (await (
      await callApi("/app/installations", await fake.appJwt())
    ).json()) as { account: { id: number; login: string } }[];

    expect(installation?.account).toMatchObject({ id: OWNER.id, login: "new-login" });
  });
});
