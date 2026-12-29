import { beforeEach, expect, test, vi } from "vitest";
import { z } from "zod";
import type { GithubRequest, Probe, ProbeApp } from "../gateway";
import { testAgain, testFirst } from "./github-test";

const appOf = (number: number): ProbeApp => ({
  appId: `id-${number}`,
  owner: "octo",
  name: `app-${number}`,
  visibility: "visible",
  lastSyncedAt: new Date(0),
  consecutiveFailures: 0,
});
const request: GithubRequest = {
  route: "GET /repos/{owner}/{repo}/issues",
  repository: appOf(1),
  purpose: "scheduled",
  schema: z.unknown(),
};
const problem = new Error("no budget");

let apps: readonly ProbeApp[];
const ask = vi.fn<Probe["ask"]>();
const askRateLimit = vi.fn<Probe["askRateLimit"]>();
const onProblem = vi.fn<(error: unknown) => void>();
const probe: Probe = { apps: () => Promise.resolve(apps), ask, askRateLimit };
const options = { probe, random: () => 0, onProblem };

beforeEach(() => {
  apps = [appOf(1), appOf(2)];
  for (const mock of [ask, askRateLimit, onProblem]) mock.mockReset();
  ask.mockRejectedValue(problem);
});

test("if every healthy app waits for the test itself, their own failures decide", async () => {
  apps = [appOf(1), appOf(2), appOf(3)];
  const result = await testFirst(options, request, () => apps);
  expect(result.isAnswered).toBe(false);
  expect(ask).not.toHaveBeenCalled();
  expect(askRateLimit).not.toHaveBeenCalled();
});

test.each([1, 2])(
  "during a pause, rate_limit decides when none of %i healthy apps can be asked",
  async (count) => {
    apps = [appOf(1), appOf(2)].slice(0, count);
    askRateLimit.mockResolvedValueOnce(true).mockResolvedValueOnce(false);

    await expect(testAgain(options, request)).resolves.toEqual({ isAnswered: true });
    expect(onProblem).not.toHaveBeenCalled();

    await expect(testAgain(options, request)).resolves.toEqual({
      isAnswered: false,
      isRateLimitAnswered: false,
    });
    expect(onProblem).toHaveBeenCalledExactlyOnceWith(problem);
  },
);

test("during a pause, one app that gave no answer makes the test a failed one", async () => {
  apps = [appOf(1), appOf(2), appOf(3)];
  ask.mockResolvedValueOnce(false);
  // Not asked yet, so the breaker asks for the kind of the pause.
  await expect(testAgain(options, request)).resolves.toEqual({
    isAnswered: false,
    isRateLimitAnswered: undefined,
  });
  expect(ask).toHaveBeenCalledTimes(3);
  expect(onProblem).toHaveBeenCalledExactlyOnceWith(problem);
});

test("if the apps cannot be read, rate_limit does not stand for them", async () => {
  const unread = { ...options, probe: { ...probe, apps: () => Promise.reject(problem) } };
  askRateLimit.mockResolvedValue(true);
  await expect(testAgain(unread, request)).rejects.toBe(problem);
  expect(askRateLimit).not.toHaveBeenCalled();
});

test("with 3 healthy apps rate_limit does not stand for those that cannot be asked", async () => {
  apps = [appOf(1), appOf(2), appOf(3)];
  await expect(testAgain(options, request)).rejects.toBe(problem);
  expect(askRateLimit).not.toHaveBeenCalled();
});

test("a first test with an app that cannot be asked has no result, also if another gave no answer", async () => {
  apps = [appOf(1), appOf(2), appOf(3)];
  ask.mockResolvedValueOnce(false);
  await expect(testFirst(options, request, () => [appOf(1)])).rejects.toBe(problem);
});

test("a first test does not ask rate_limit for an app that cannot be asked", async () => {
  await expect(testFirst(options, request, () => [appOf(1)])).rejects.toBe(problem);
  apps = [appOf(2)];
  await expect(testFirst(options, request, () => [appOf(1)])).rejects.toBe(problem);
  expect(askRateLimit).not.toHaveBeenCalled();
});

test("a repository that has no ID yet is known by its name", async () => {
  apps = [appOf(1), appOf(2), { ...appOf(3), owner: "other", name: "app-1" }];
  ask.mockResolvedValue(false);
  await testFirst(options, request, () => [{ owner: "Octo", name: "App-1" }]);
  expect(ask.mock.calls.map(([, repository]) => repository)).toEqual([apps[1], apps[2]]);
});
