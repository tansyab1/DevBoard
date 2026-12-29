import { expect, test, vi } from "vitest";
import { z } from "zod";
import type { GithubRequest, Probe, ProbeApp } from "../gateway";
import { testFirst } from "./github-test";

test("if every healthy app waits for the test itself, their own failures decide", async () => {
  const apps = [1, 2].map((number): ProbeApp => ({
    appId: `id-${number}`,
    owner: "octo",
    name: `app-${number}`,
    visibility: "visible",
    lastSyncedAt: new Date(0),
    consecutiveFailures: 0,
  }));
  const probe = {
    apps: () => Promise.resolve(apps),
    ask: vi.fn<Probe["ask"]>(),
    askRateLimit: vi.fn<Probe["askRateLimit"]>(),
  };
  const request: GithubRequest = {
    route: "GET /repos/{owner}/{repo}/issues",
    repository: apps[0] as ProbeApp,
    purpose: "scheduled",
    schema: z.unknown(),
  };

  const result = await testFirst({ probe, random: () => 0 }, request, () => apps);

  expect(result.isAnswered).toBe(false);
  expect(probe.ask).not.toHaveBeenCalled();
  expect(probe.askRateLimit).not.toHaveBeenCalled();
});
