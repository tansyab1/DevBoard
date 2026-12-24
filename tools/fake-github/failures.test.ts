import { afterEach, beforeEach, describe, expect, test } from "vitest";

import { INSTALLATION_ID, OWNER } from "./app";
import { failingGroup, failureAt, failuresSchema, type FailureRequest } from "./failures";
import { SCENARIO_NAMES } from "./scenarios";
import { startFakeGithub, type FakeGithub } from "./server";

const MINUTE = 60_000;
const ONE = `/repos/${OWNER.login}/first-app`;
const TWO = `/repos/${OWNER.login}/second-app`;

let fake: FakeGithub;

beforeEach(async () => {
  fake = await startFakeGithub();
});
afterEach(() => fake.close());

const callApi = (path: string, init: RequestInit = {}) =>
  fetch(new URL(path, fake.urls.api), {
    ...init,
    headers: { authorization: `Bearer ${fake.installationToken()}` },
  });
const statusOf = async (path: string) => (await callApi(path)).status;
const statusesOf = async (path: string, times: number) => {
  const statuses: number[] = [];
  for (let index = 0; index < times; index += 1) statuses.push(await statusOf(path));
  return statuses;
};
const query = (text: string, operationName?: string) =>
  callApi("/graphql", { method: "POST", body: JSON.stringify({ query: text, operationName }) });

const BAD_GATEWAY = { type: "answer", status: 502 } as const;

describe("failures over HTTP", () => {
  test("one endpoint can fail while others work", async () => {
    const { id } = fake.control.addFailures({
      match: { kind: "issue_list" },
      effects: BAD_GATEWAY,
    });

    expect(await statusOf(`${ONE}/issues`)).toBe(502);
    expect(await statusOf(`${TWO}/issues`)).toBe(502);
    expect(await statusOf(ONE)).toBe(200);
    expect(await statusOf(`${ONE}/releases`)).toBe(200);
    expect(await statusOf("/rate_limit")).toBe(200);
    fake.control.removeFailures({ id });
    expect(await statusOf(`${ONE}/issues`)).toBe(200);
  });

  test("one repository can fail while others work, by name or ID", async () => {
    fake.control.addFailures({
      match: { repository: `${OWNER.login}/FIRST-app` },
      effects: BAD_GATEWAY,
    });
    const second = fake.control.state().repositories[1];
    if (!second) throw new Error("no repository");

    expect(await statusOf(`${ONE}/issues`)).toBe(502);
    expect(await statusOf(TWO)).toBe(200);
    fake.control.clearFailures();
    fake.control.addFailures({ match: { repository: second.id }, effects: BAD_GATEWAY });
    expect([await statusOf(ONE), await statusOf(TWO)]).toEqual([200, 502]);
  });

  test("a GraphQL request fails with the repositories and the operation that it names", async () => {
    const read = (name: string) =>
      `query Read { a: repository(owner: "${OWNER.login}", name: "${name}") { id } }`;
    fake.control.addFailures({
      match: { kind: "graphql", repository: `${OWNER.login}/first-app` },
      effects: BAD_GATEWAY,
    });

    expect((await query(read("first-app"))).status).toBe(502);
    expect((await query(read("second-app"))).status).toBe(200);
    fake.control.clearFailures();
    fake.control.addFailures({ match: { operation: "Read" }, effects: BAD_GATEWAY });
    expect((await query(read("second-app"), "Read")).status).toBe(502);
    expect((await query("query Other { rateLimit { cost } }")).status).toBe(200);
  });

  test("random failures use a seed", async () => {
    const run = async (seed: number) => {
      fake.control.clearFailures();
      fake.control.addFailures({ seed, probability: 0.5, effects: BAD_GATEWAY });
      return statusesOf(ONE, 24);
    };
    const first = await run(1);

    expect(await run(1)).toEqual(first);
    expect(await run(2)).not.toEqual(first);
    expect(new Set(first)).toEqual(new Set([200, 502]));
  });

  test("the draws of one repository do not depend on requests to another", async () => {
    const run = async (isMixed: boolean) => {
      fake.control.clearFailures();
      fake.control.addFailures({ seed: 7, probability: 0.5, effects: BAD_GATEWAY });
      const statuses: number[] = [];
      for (let index = 0; index < 16; index += 1) {
        if (isMixed) await statusOf(TWO);
        statuses.push(await statusOf(ONE));
      }
      return statuses;
    };

    expect(await run(true)).toEqual(await run(false));
  });

  test("answers can hang", async () => {
    fake.control.addFailures({ match: { kind: "issue_list" }, effects: { type: "hang" } });
    const hanging = callApi(`${ONE}/issues`, { signal: AbortSignal.timeout(150) });

    await expect(hanging).rejects.toMatchObject({ name: "TimeoutError" });
    expect(fake.control.requests({ kind: "issue_list" })).toMatchObject([{ status: null }]);
    expect(await statusOf(ONE)).toBe(200);
  });

  test("answers can be slow, and connections can break", async () => {
    fake.control.addFailures({
      match: { kind: "repository" },
      effects: { type: "slow", minMs: 60, maxMs: 80 },
    });
    fake.control.addFailures({ match: { kind: "release_list" }, effects: { type: "disconnect" } });
    const start = performance.now();

    expect(await statusOf(ONE)).toBe(200);
    expect(performance.now() - start).toBeGreaterThan(55);
    await expect(callApi(`${ONE}/releases`)).rejects.toThrow();
  });

  test("a group fails, recovers and fails again on the clock of the fake", async () => {
    fake.control.setClock({ at: "2026-12-03T10:00:00Z" });
    fake.control.addFailures({
      match: { repository: `${OWNER.login}/first-app` },
      effects: BAD_GATEWAY,
      startAfterMs: 5 * MINUTE,
      cycle: { failMs: 20 * MINUTE, workMs: 10 * MINUTE, times: 2 },
    });
    const seen = [await statusOf(ONE)];
    for (const minutes of [10, 20, 10, 20, 20]) {
      fake.control.advanceClock({ ms: minutes * MINUTE });
      seen.push(await statusOf(ONE));
    }

    // At 0, 10, 30, 40, 60 and 80 minutes. It fails from 5 to 25 and from 35 to 55.
    expect(seen).toEqual([200, 502, 200, 502, 200, 200]);
  });

  test("a test fault goes first, and a registry can fail too", async () => {
    fake.control.addFailures({ effects: BAD_GATEWAY });
    fake.control.addFault({ match: {}, effect: { type: "answer", status: 503 }, times: 1 });

    expect(await statusesOf(ONE, 2)).toEqual([503, 502]);
    expect((await fetch(new URL("/some-package", fake.urls.npm))).status).toBe(502);
    fake.control.clearFailures();
    fake.control.addFailures({ match: { service: "pypi" }, effects: BAD_GATEWAY });
    expect((await fetch(new URL("/some-package", fake.urls.npm))).status).toBe(404);
    expect((await fetch(new URL("/pypi/some-package/json", fake.urls.pypi))).status).toBe(502);
  });
});

describe("failures without a server, for simulations", () => {
  const ALL = Array.from({ length: 200 }, (_, index) => index + 1);
  const request = (change: Partial<FailureRequest> = {}): FailureRequest => ({
    service: "api",
    method: "GET",
    kind: "issue_list",
    operation: undefined,
    repositories: [{ id: 1, fullName: "demo-owner/one" }],
    ...change,
  });
  const moment = (at: number, sequence = 0) => ({ at, sequence, repositoryIds: ALL });

  test("a group has the exact size, and the seed chooses it", () => {
    const rule = failuresSchema.parse({ effects: BAD_GATEWAY, group: { size: 20 } });
    const group = failingGroup(rule, 0, ALL);

    expect(group).toHaveLength(20);
    expect(failingGroup(rule, 0, [...ALL].reverse()).toSorted()).toEqual(group.toSorted());
    expect(failingGroup({ ...rule, seed: "other" }, 0, ALL)).not.toEqual(group);
    for (const id of ALL) {
      const effect = failureAt(
        rule,
        request({ repositories: [{ id, fullName: `demo-owner/r${id}` }] }),
        moment(0),
      );
      expect(effect !== undefined).toBe(group.includes(id));
    }
  });

  test("a share is rounded down", () => {
    const rule = failuresSchema.parse({ effects: BAD_GATEWAY, group: { share: 0.1 } });

    expect(failingGroup(rule, 0, ALL.slice(0, 59))).toHaveLength(5);
  });

  test("the group stays the same, or is another one in each cycle", () => {
    const cycle = { failMs: 20 * MINUTE, workMs: 20 * MINUTE };
    const same = failuresSchema.parse({ effects: BAD_GATEWAY, group: { size: 20 }, cycle });
    const other = failuresSchema.parse({
      effects: BAD_GATEWAY,
      group: { size: 20, changes: true },
      cycle,
    });
    const next = 40 * MINUTE;

    expect(failingGroup(same, next, ALL)).toEqual(failingGroup(same, 0, ALL));
    expect(failingGroup(other, next, ALL)).not.toEqual(failingGroup(other, 0, ALL));
    expect(failingGroup(other, next + MINUTE, ALL)).toEqual(failingGroup(other, next, ALL));
  });

  test("a request without a repository is in no group", () => {
    const rule = failuresSchema.parse({ effects: BAD_GATEWAY, group: { share: 1 } });

    expect(failureAt(rule, request({ kind: "token", repositories: [] }), moment(0))).toBe(
      undefined,
    );
    expect(failureAt(rule, request(), moment(0))).toEqual(BAD_GATEWAY);
  });

  test("a rule ends", () => {
    const rule = failuresSchema.parse({
      effects: BAD_GATEWAY,
      startAfterMs: MINUTE,
      endAfterMs: 3 * MINUTE,
    });
    const isFailing = (at: number) => failureAt(rule, request(), moment(at)) !== undefined;

    expect([0, 1, 2, 3].map((minutes) => isFailing(minutes * MINUTE))).toEqual([
      false,
      true,
      true,
      false,
    ]);
  });

  test("the share of random failures is near the probability", () => {
    const rule = failuresSchema.parse({ effects: BAD_GATEWAY, probability: 0.3 });
    const failed = ALL.flatMap((id) =>
      [0, 1, 2, 3, 4].map((sequence) => ({ id, sequence })),
    ).filter(({ id, sequence }) =>
      failureAt(
        rule,
        request({ repositories: [{ id, fullName: `demo-owner/r${id}` }] }),
        moment(0, sequence),
      ),
    );

    expect(failed.length / 1_000).toBeGreaterThan(0.25);
    expect(failed.length / 1_000).toBeLessThan(0.35);
  });

  test("one of several effects is drawn, and a slow answer has a time within its limits", () => {
    const rule = failuresSchema.parse({
      effects: [BAD_GATEWAY, { type: "slow", minMs: 100, maxMs: 200 }],
    });
    const effects = ALL.map((sequence) => failureAt(rule, request(), moment(0, sequence)));
    const delays = effects.flatMap((effect) => (effect?.type === "delay" ? [effect.ms] : []));

    expect(effects).toContainEqual(BAD_GATEWAY);
    expect(Math.min(...delays)).toBeGreaterThanOrEqual(100);
    expect(Math.max(...delays)).toBeLessThanOrEqual(200);
    expect(new Set(delays).size).toBeGreaterThan(10);
  });

  test("a rule that cannot work is refused", () => {
    expect(() => failuresSchema.parse({ effects: [] })).toThrow();
    expect(() => failuresSchema.parse({ effects: BAD_GATEWAY, probability: 2 })).toThrow();
    expect(() => failuresSchema.parse({ effects: { type: "slow", minMs: 2, maxMs: 1 } })).toThrow();
    expect(() =>
      failuresSchema.parse({ effects: BAD_GATEWAY, group: { size: 1, share: 0.1 } }),
    ).toThrow();
  });
});

describe("the whole fake", () => {
  test("marker and hostile scenarios load", async () => {
    for (const name of ["marker", "hostile-content"] as const) {
      fake.control.loadScenario({ name });
      const list = await callApi("/installation/repositories");
      const { repositories } = (await list.json()) as { repositories: { full_name: string }[] };

      expect(repositories.length).toBeGreaterThan(0);
      for (const { full_name: fullName } of repositories) {
        expect(await statusOf(`/repos/${fullName}/issues?state=all`)).toBe(200);
      }
    }
  });

  test("every scenario of the plan has a name", () => {
    expect([...SCENARIO_NAMES].toSorted()).toEqual([
      "empty",
      "hostile-content",
      "long-content",
      "marker",
      "partial-outage",
      "portfolio-100",
      "portfolio-200",
      "portfolio-50",
    ]);
  });

  test("every route of both parts answers through one server", async () => {
    fake.control.putContent({
      repository: `${OWNER.login}/first-app`,
      commits: 1,
      files: { a: "b" },
    });
    const [blob] = fake.control.files({ repository: `${OWNER.login}/first-app` });
    fake.control.putPackage({ registry: "npm", name: "demo", versions: ["1.0.0"] });
    fake.control.putPackage({ registry: "pypi", name: "demo", versions: ["1.0.0"] });
    const app = { authorization: `Bearer ${await fake.appJwt()}` };
    const gone = { authorization: `Bearer ${fake.installationToken()}` };
    const calls: [keyof typeof fake.urls, string, number, RequestInit?][] = [
      ["web", "/login/oauth/authorize", 404],
      ["web", "/login/oauth/access_token", 200, { method: "POST" }],
      ["web", "/apps/fake-devboard/installations/new", 302, { redirect: "manual" }],
      ["api", "/app", 200, { headers: app }],
      ["api", "/app/installations", 200, { headers: app }],
      ["api", `/app/installations/${INSTALLATION_ID}`, 200, { headers: app }],
      [
        "api",
        `/app/installations/${INSTALLATION_ID}/access_tokens`,
        201,
        { method: "POST", headers: app },
      ],
      ["api", "/user", 403],
      ["api", "/rate_limit", 200],
      ["api", "/installation/repositories", 200],
      ["api", ONE, 200],
      ["api", `${ONE}/issues`, 200],
      ["api", `${ONE}/releases`, 200],
      ["api", `${ONE}/milestones`, 200],
      ["api", `${ONE}/contributors`, 200],
      ["api", `${ONE}/git/blobs/${blob?.sha}`, 200],
      ["api", `${ONE}/contents/a`, 200],
      ["api", `${ONE}/stargazers/history`, 200],
      ["api", `${ONE}/stargazers/count`, 200],
      ["api", `${ONE}/stargazers`, 403],
      ["api", "/graphql", 200, { method: "POST", body: '{"query":"{ rateLimit { cost } }"}' }],
      ["npm", "/demo", 200],
      ["npm", "/demo/latest", 200],
      ["pypi", "/pypi/demo/json", 200],
      ["pypi", "/pypi/demo/1.0.0/json", 200],
      ["api", "/installation/token", 204, { method: "DELETE", headers: gone }],
    ];
    for (const [service, path, status, init] of calls) {
      const url = new URL(path, fake.urls[service]);
      const response = await fetch(url, {
        headers: { authorization: `Bearer ${fake.installationToken()}` },
        ...init,
      });
      expect({ path, status: response.status }).toEqual({ path, status });
    }

    expect(fake.control.requests({}).filter(({ kind }) => kind === null)).toEqual([]);
  });
});
