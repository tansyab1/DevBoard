import { afterEach, beforeEach, describe, expect, test } from "vitest";

import { OWNER } from "../app";
import { startFakeGithub, type FakeGithub } from "../server";
import { SCENARIO_NAMES, scenario, type ScenarioName } from ".";

const AT = "2026-12-03T10:00:00Z";
const HOSTILE_SCHEMES = ["javascript:", "data:", "vbscript:", "file:"];

let fake: FakeGithub;

beforeEach(async () => {
  fake = await startFakeGithub();
});
afterEach(() => fake.close());

const textOf = (name: ScenarioName, at = AT) => JSON.stringify(scenario(name, Date.parse(at)));
const callApi = (path: string) =>
  fetch(new URL(path, fake.urls.api), {
    headers: { authorization: `Bearer ${fake.installationToken()}` },
  });

/** Reads everything that an import reads, for each repository of the installation. */
async function readAll() {
  const names: string[] = [];
  let next: string | undefined = "/installation/repositories?per_page=100";
  while (next !== undefined) {
    const response: Response = await callApi(next);
    const body = (await response.json()) as { repositories: { full_name: string }[] };
    names.push(...body.repositories.map(({ full_name: fullName }) => fullName));
    next = /<([^>]+)>; rel="next"/.exec(response.headers.get("link") ?? "")?.[1];
  }
  for (const name of names) {
    for (const part of [
      "issues?state=all&per_page=100",
      "releases",
      "milestones",
      "contributors",
      "stargazers/history",
    ]) {
      const { status } = await callApi(`/repos/${name}/${part}`);
      if (![200, 204].includes(status)) throw new Error(`${name}/${part}: ${status}`);
    }
  }
  return names;
}

describe("every scenario", () => {
  test.each(SCENARIO_NAMES)("%s is the same at the same time, and moves with the time", (name) => {
    expect(textOf(name)).toBe(textOf(name));
    if (name !== "empty") expect(textOf(name, "2027-02-01T00:00:00Z")).not.toBe(textOf(name));
  });

  test.each(SCENARIO_NAMES)("%s has no date after its time, except for due dates", (name) => {
    const text = textOf(name).replaceAll(/"dueOn":"[^"]+"/g, "");
    const dates = [...text.matchAll(/"(\d{4}-\d\d-\d\d(?:T[\d:.]+Z)?)"/g)].map(([, date]) => date);

    for (const date of dates) expect(Date.parse(date ?? "")).toBeLessThanOrEqual(Date.parse(AT));
  });

  test.each(SCENARIO_NAMES)("%s has an owner who can sign in and one installation", (name) => {
    const { accounts, installations } = scenario(name, Date.parse(AT));

    expect(accounts[0]?.id).toBe(OWNER.id);
    expect(installations).toHaveLength(1);
  });

  test("loads and answers", async () => {
    const sizes: Record<string, number> = {};
    for (const name of SCENARIO_NAMES) {
      if (name === "partial-outage" || name === "portfolio-200") continue;
      // A new minute, because all these requests are more than GitHub allows in one.
      fake.control.advanceClock({ ms: 61_000 });
      const loaded = fake.control.loadScenario({ name, at: AT });
      sizes[name] = (await readAll()).length;
      expect(loaded).toEqual({ name, at: "2026-12-03T10:00:00.000Z", repositories: sizes[name] });
    }

    expect(sizes).toEqual({
      "portfolio-50": 50,
      "portfolio-100": 100,
      "long-content": 60,
      "hostile-content": 2,
      marker: 2,
      empty: 0,
    });
  }, 60_000);

  test("without a time it uses the clock of the fake", () => {
    fake.control.setClock({ at: AT });

    expect(fake.control.loadScenario({ name: "portfolio-200" })).toEqual({
      name: "portfolio-200",
      at: "2026-12-03T10:00:00.000Z",
      repositories: 200,
    });
  });

  test("a second scenario leaves nothing of the first", async () => {
    fake.control.loadScenario({ name: "partial-outage" });
    fake.control.putPackage({ registry: "npm", name: "left-over", versions: ["1.0.0"] });
    fake.control.loadScenario({ name: "marker" });

    expect((await fetch(new URL("/left-over", fake.urls.npm))).status).toBe(404);
    expect(fake.control.state().repositories).toHaveLength(2);
    expect((await callApi("/repos/marker-owner/marker-repo/issues")).status).toBe(200);
  });
});

describe("portfolio", () => {
  test("its first app has the numbers of R-024 and R-025", async () => {
    fake.control.loadScenario({ name: "portfolio-50", at: AT });
    fake.control.setClock({ at: AT });
    const { repositories } = fake.control.state();
    const path = `/repos/${OWNER.login}/${repositories[0]?.name}`;
    const read = async <T>(part: string) => (await (await callApi(path + part)).json()) as T;
    const open = await read<{ pull_request?: object }[]>("/issues?per_page=100");
    const pages = await Promise.all(
      [1, 2].map((page) => read<{ total: number }[]>(`/stargazers/history?page=${page}`)),
    );

    expect(open.filter((item) => !item.pull_request)).toHaveLength(7);
    expect(open.filter((item) => item.pull_request)).toHaveLength(3);
    expect(await read<object[]>("/contributors?per_page=100")).toHaveLength(23);
    expect(pages.flat().reduce((sum, { total }) => sum + total, 0)).toBe(120);
    expect(await read("/stargazers/count")).toEqual({ count: 120 });
  });

  test("a larger portfolio holds the smaller one, and the outage has the data of 50 apps", () => {
    const [small, large, outage] = (
      ["portfolio-50", "portfolio-200", "partial-outage"] as const
    ).map((name) => scenario(name, Date.parse(AT)));

    expect(large?.repositories.slice(0, 50)).toEqual(small?.repositories);
    expect(outage?.contents).toEqual(small?.contents);
  });

  test("it has forks, archived, private and quiet apps", () => {
    const { repositories } = scenario("portfolio-50", Date.parse(AT));

    for (const key of ["fork", "archived", "private"] as const) {
      expect(repositories.some((repository) => repository[key])).toBe(true);
      expect(repositories.some((repository) => !repository[key])).toBe(true);
    }
  });
});

test("partial-outage fails the issue lists and nothing else", async () => {
  fake.control.loadScenario({ name: "partial-outage", at: AT });
  const path = `/repos/${OWNER.login}/${fake.control.state().repositories[0]?.name}`;

  expect((await callApi(`${path}/issues`)).status).toBe(502);
  expect((await callApi(path)).status).toBe(200);
  expect((await callApi(`${path}/releases`)).status).toBe(200);
});

test("long-content has long names, tags of 44 characters and several scripts", () => {
  const { repositories, contents } = scenario("long-content", Date.parse(AT));
  const text = textOf("long-content");

  expect(repositories.every(({ name }) => name.length >= 60 && name.length <= 100)).toBe(true);
  expect(contents[0]?.releases?.[0]?.tag).toHaveLength(44);
  for (const script of ["Arab", "Hebr", "Hani", "Hira", "Hang", "Cyrl", "Deva", "Thai", "Grek"]) {
    expect(text).toMatch(new RegExp(`\\p{Script=${script}}`, "u"));
  }
  expect(text).toMatch(/\p{Extended_Pictographic}/u);
  expect(text).toMatch(/\p{Mark}{3}/u);
});

test("hostile-content attacks in every text that DevBoard shows", async () => {
  const { contents, repositories, packages } = scenario("hostile-content", Date.parse(AT));
  const [content] = contents;
  const files = content?.files ?? {};
  const places = [
    repositories[0]?.description,
    content?.items?.map(({ title }) => title).join(""),
    content?.releases?.map(({ body, tag }) => `${body}${tag}`).join(""),
    content?.milestones?.map(({ title }) => title).join(""),
    files["ROADMAP.md"],
    files["docs/product/prd.md"],
  ];

  for (const place of places) expect(place).toMatch(/<script|onerror=/i);
  for (const scheme of HOSTILE_SCHEMES) {
    expect(files["ROADMAP.md"]?.toLowerCase()).toContain(scheme);
    expect(files[".devboard.yml"]?.toLowerCase()).toContain(scheme);
  }
  // Control characters, and characters that turn the direction of the text.
  const titles = places[1] ?? "";
  for (const code of [0x07, 0x1b, 0x202e, 0x200b]) {
    expect(titles).toContain(String.fromCodePoint(code));
  }
  expect(packages.some(({ versions }) => versions.some((version) => version.length > 1_000))).toBe(
    true,
  );
  expect(Buffer.byteLength(files["docs/roadmap.md"] ?? "")).toBeGreaterThan(1_048_576);
  fake.control.loadScenario({ name: "hostile-content" });
  const list = await callApi(`/repos/${OWNER.login}/${repositories[0]?.name}/issues?state=all`);
  expect(await list.json()).toHaveLength(content?.items?.length ?? 0);
});

test("marker has its word in every kind of text and in every name", () => {
  const { repositories, contents, accounts } = scenario("marker", Date.parse(AT));
  const [content] = contents;

  expect(accounts[0]?.login).toBe("marker-owner");
  expect(repositories[0]?.name).toBe("marker-repo");
  for (const part of [
    repositories[0]?.description,
    repositories[0]?.homepage,
    repositories[0]?.topics,
    content?.items?.[0]?.title,
    content?.items?.[0]?.author,
    content?.items?.[0]?.comments,
    content?.releases,
    content?.milestones,
    content?.contributors,
    content?.files?.["ROADMAP.md"],
    content?.files?.[".devboard.yml"],
  ]) {
    expect(JSON.stringify(part)).toContain("marker");
  }
  // The other app shares contributors, and nothing else of it has the word.
  expect(repositories[1]?.name).not.toContain("marker");
  expect(contents[1]?.contributors).toEqual(content?.contributors);
});

test("no address in a scenario leads to a real site", () => {
  const allowed = /^(?:[\w-]+\.)*(?:example|test|invalid|example\.(?:com|org|net))$/;
  for (const name of SCENARIO_NAMES) {
    for (const [, host = ""] of textOf(name).matchAll(/https?:\/\/([\w.-]+)/gi)) {
      expect({ name, host, isAllowed: allowed.test(host.toLowerCase()) }).toMatchObject({
        isAllowed: true,
      });
    }
  }
});
