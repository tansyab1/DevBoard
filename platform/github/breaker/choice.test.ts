import { expect, test } from "vitest";
import type { ProbeApp } from "../gateway";
import { chooseApps } from "./choice";

test("every app is chosen equally often", () => {
  const apps = Array.from({ length: 20 }, (_, index): ProbeApp => ({
    appId: `id-${index}`,
    owner: "octo",
    name: `app-${index}`,
    visibility: "visible",
    lastSyncedAt: new Date(0),
    consecutiveFailures: 0,
  }));
  // The generator of Park and Miller: the same numbers in every run.
  let state = 1;
  const random = () => {
    state = (state * 48_271) % 2_147_483_647;
    return state / 2_147_483_647;
  };

  const counts = new Map(apps.map(({ name }) => [name, 0]));
  for (let round = 0; round < 10_000; round++) {
    for (const { name } of chooseApps(apps, 5, random))
      counts.set(name, (counts.get(name) ?? 0) + 1);
  }

  // 2,500 each on average, with a standard deviation of 43.
  expect(counts.size).toBe(20);
  expect(Math.min(...counts.values())).toBeGreaterThan(2_300);
  expect(Math.max(...counts.values())).toBeLessThan(2_700);
});
