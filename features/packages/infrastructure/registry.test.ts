import { inspect } from "node:util";
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import { createOutboundFetch } from "@/platform/http/outbound";
import { createLogger } from "@/platform/logging";
import { startFakeGithub, type FakeGithub } from "@/tools/fake-github/server";
import { createRegistryClient, type RegistryClient } from "./registry";

const MARKER = "marker-of-the-registry";
const NPM = { registry: "npm", name: "demo-kit" } as const;
const PYPI = { registry: "pypi", name: "Demo_Kit" } as const;
const BOTH = [NPM, PYPI];

let fake: FakeGithub;
let lookUp: RegistryClient;
let lines: string[];

beforeEach(async () => {
  fake = await startFakeGithub();
  fake.control.putPackage({ ...NPM, versions: ["1.0.0", "1.1.0"] });
  fake.control.putPackage({ ...PYPI, versions: ["0.9", "1.0"] });
  lines = [];
  const config = {
    environment: "test",
    githubApiUrl: fake.urls.api,
    githubWebUrl: fake.urls.web,
    npmRegistryUrl: fake.urls.npm,
    pypiUrl: fake.urls.pypi,
  } as const;
  const log = createLogger((line) => lines.push(line));
  lookUp = createRegistryClient({ config, fetch: createOutboundFetch(config), log });
});
afterEach(async () => {
  vi.useRealTimers();
  vi.restoreAllMocks();
  await fake.close();
});

const turn = () => new Promise((resolve) => setImmediate(resolve));
const requests = () => fake.control.requests({}).map(({ service, path }) => `${service} ${path}`);
const answerWith = (item: (typeof BOTH)[number], status: number, body?: unknown, headers = {}) =>
  fake.control.addFailures({
    match: { service: item.registry },
    effects: { type: "answer", status, body, headers },
  });
const versionBody = (version: unknown) => ({ version, info: { version } });

/** The failure has its code in the result and in one line of the log, and nothing of the names or the answer. */
async function expectFailure(item: (typeof BOTH)[number], code: string) {
  expect(await lookUp(item)).toEqual({ status: "failed", code });
  expect(lines).toHaveLength(1);
  expect(JSON.parse(lines[0] ?? "")).toMatchObject({ registry: item.registry, code });
  expect(lines.join().toLowerCase()).not.toMatch(/demo|marker/);
}

test("gives the latest version of each registry", async () => {
  expect(await lookUp(NPM)).toEqual({ status: "found", version: "1.1.0" });
  expect(await lookUp(PYPI)).toEqual({ status: "found", version: "1.0" });
  expect(lines).toEqual([]);
});

test("a name with a scope is one part of the path, and PyPI is asked for the normal form", async () => {
  const scoped = { registry: "npm", name: "@demo-scope/kit" } as const;
  fake.control.putPackage({ ...scoped, versions: ["3.0.0"] });
  const fetch = vi.spyOn(globalThis, "fetch");
  expect(await lookUp(scoped)).toEqual({ status: "found", version: "3.0.0" });
  await lookUp({ registry: "pypi", name: "Demo-_.Kit" });
  expect(fetch.mock.calls.map(([request]) => (request as Request).url)).toEqual([
    `${fake.urls.npm}/%40demo-scope%2Fkit/latest`,
    `${fake.urls.pypi}/pypi/demo-kit/json`,
  ]);
});

test("npm is asked for a name with capitals as it is written", async () => {
  const old = { registry: "npm", name: "JSONStream" } as const;
  fake.control.putPackage({ ...old, versions: ["1.3.5"] });
  fake.control.putPackage({ registry: "npm", name: "jsonstream", versions: ["1.0.3"] });
  expect(await lookUp(old)).toEqual({ status: "found", version: "1.3.5" });
  expect(requests()).toEqual(["npm /JSONStream/latest"]);
});

test("requests go only to the two registry hosts", async () => {
  const fetch = vi.spyOn(globalThis, "fetch").mockImplementation(() => Promise.reject(new Error()));
  const config = {
    environment: "production",
    githubApiUrl: "https://api.github.com",
    githubWebUrl: "https://github.com",
    npmRegistryUrl: "https://registry.npmjs.org",
    pypiUrl: "https://pypi.org",
  } as const;
  const production = createRegistryClient({
    config,
    fetch: createOutboundFetch(config),
    log: createLogger(() => {}),
  });
  for (const item of BOTH) await production(item);
  expect(fetch.mock.calls.map(([request]) => (request as Request).url)).toEqual([
    "https://registry.npmjs.org/demo-kit/latest",
    "https://pypi.org/pypi/demo-kit/json",
  ]);
});

test.each(BOTH)("404 is not published: $registry", async (item) => {
  fake.control.removePackage(item);
  expect(await lookUp(item)).toEqual({ status: "not_published" });
  expect(lines).toEqual([]);
});

test.each(["../-/all", "@demo/../x", "demo-kit?x=1", "https://example.com/", "a".repeat(1_000)])(
  "the name %j reaches no registry",
  async (name) => {
    for (const registry of ["npm", "pypi"] as const) {
      expect(await lookUp({ registry, name })).toEqual({ status: "failed", code: "invalid_name" });
    }
    expect(requests()).toEqual([]);
    expect(lines).toHaveLength(2);
    expect(lines.join()).not.toMatch(/demo|example|aaaa/);
  },
);

describe("a registry that fails", () => {
  test.each(BOTH)("timeout is unavailable: $registry, after 10 seconds", async (item) => {
    fake.control.addFailures({ match: { service: item.registry }, effects: { type: "hang" } });
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    const ended = vi.fn();
    const lookup = expectFailure(item, "timeout").finally(ended);
    // Not `vi.waitUntil`, which moves the clock.
    while (requests().length === 0) await turn();
    await vi.advanceTimersByTimeAsync(9_999);
    await turn();
    expect(ended).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(1);
    await lookup;
  });

  test.each([400, 401, 403, 405, 410, 429, 500, 503])("status %i is a failure", async (status) => {
    answerWith(NPM, status, versionBody(MARKER));
    await expectFailure(NPM, "unexpected_status");
    expect(JSON.parse(lines[0] ?? "")).toMatchObject({ status });
    expect(requests()).toHaveLength(1);
  });

  test.each(BOTH)("a redirect is not followed: $registry", async (item) => {
    // Also not to the same registry, and not to the GitHub API, which the wrapper knows.
    answerWith(item, 302, undefined, { location: `${fake.urls.api}/rate_limit` });
    await expectFailure(item, "redirect_refused");
    expect(requests()).toHaveLength(1);
  });

  test("an answer over 10 MB is a failure", async () => {
    answerWith(PYPI, 200, { info: { version: "1.0" }, text: "x".repeat(10 * 1_024 * 1_024) });
    await expectFailure(PYPI, "too_large");
  });

  test("a registry that cannot be reached is a failure", async () => {
    await fake.close();
    await expectFailure(NPM, "network");
  });

  test("a mistake of our own is not taken for a failing registry", async () => {
    const mistake = new TypeError("A mistake");
    const broken = createRegistryClient({
      config: { npmRegistryUrl: fake.urls.npm, pypiUrl: fake.urls.pypi },
      fetch: () => Promise.reject(mistake),
      log: createLogger(() => {}),
    });
    await expect(broken(NPM)).rejects.toBe(mistake);
  });
});

describe("a false answer", () => {
  test.each(BOTH)("a version of 5,000 characters is refused: $registry", async (item) => {
    fake.control.putPackage({ ...item, versions: [`1.0.${"9".repeat(4_996)}`] });
    await expectFailure(item, "invalid_answer");
  });

  test.each(
    BOTH.flatMap((item) =>
      [
        "",
        `<b>${MARKER}</b>`,
        "1.0.0<script>",
        "1.0.0 ",
        "1.0.0\n",
        "1.0.0\u202E",
        "latest",
        "../1",
        "1.0.0&x",
        `1.0.0-${"a".repeat(251)}`,
        1,
        null,
        [MARKER],
        undefined,
      ].map((version) => [item.registry, version, item] as const),
    ),
  )("%s: %j is no version", async (_, version, item) => {
    answerWith(item, 200, versionBody(version));
    await expectFailure(item, "invalid_answer");
  });

  test.each([
    ["text that is no JSON", `<html>${MARKER}`],
    ["a list", [MARKER]],
    ["null", null],
    ["10,000 nested lists", "[".repeat(10_000)],
  ])("%s is refused", async (_, body) => {
    for (const item of BOTH) {
      lines = [];
      answerWith(item, 200, body);
      await expectFailure(item, "invalid_answer");
    }
  });

  test.each([
    [NPM, ["0.0.1", "1.2.3-beta.1", "1.2.3+build.5", `1.0.0-${"a".repeat(250)}`]],
    [PYPI, ["1", "2024.1.post1", "1!2.0rc1", "1.0+local.7", "0.1.dev0", "2004d"]],
  ])("the usual forms are accepted: %o", async (item, versions) => {
    for (const version of versions) {
      fake.control.putPackage({ ...item, versions: [version] });
      expect(await lookUp(item)).toEqual({ status: "found", version });
    }
  });
});

test("the caller can cancel, which is no failure of the registry", async () => {
  const reason = new Error("The job was stopped");
  const lookup = lookUp(NPM, { signal: AbortSignal.abort(reason) });
  await expect(lookup).rejects.toBe(reason);
  expect(inspect(lines)).toBe("[]");
});
