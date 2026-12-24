/**
 * The scenarios of `specs/plan.md`, section 6. Each is a function of a time, and all its dates count
 * back from there, so the same time gives the same data in every run. A test that compares pictures
 * should pass `at`, and give the browser and DevBoard the same clock.
 */
import { z } from "zod";

import { loadSchema, type World } from "../app";
import { contentSchema, type Contents } from "../contents";
import { command, failuresSchema, type Failures } from "../failures";
import type { Now } from "../limits";
import { packageSchema, type Packages } from "../registries";
import { starsSchema, type Stars } from "../stars";
import { base, type Scenario } from "./data";
import { partialOutage, portfolio } from "./portfolio";
import { hostileContent, longContent, marker } from "./texts";

const MINUTE = 60_000;

export const SCENARIO_NAMES = [
  "portfolio-50",
  "portfolio-100",
  "portfolio-200",
  "long-content",
  "hostile-content",
  "marker",
  "empty",
  "partial-outage",
] as const;
export type ScenarioName = (typeof SCENARIO_NAMES)[number];

const SCENARIOS: Readonly<Record<ScenarioName, (at: number) => Scenario>> = {
  "portfolio-50": (at) => portfolio(at, 50),
  "portfolio-100": (at) => portfolio(at, 100),
  "portfolio-200": (at) => portfolio(at, 200),
  "long-content": longContent,
  "hostile-content": hostileContent,
  marker,
  empty: () => base(),
  "partial-outage": partialOutage,
};

export const scenario = (name: ScenarioName, at: number): Scenario => SCENARIOS[name](at);

export interface ScenarioTarget {
  readonly now: Now;
  readonly world: World;
  readonly contents: Contents;
  readonly stars: Stars;
  readonly packages: Packages;
  readonly failures: Failures;
}

const inputSchema = z.strictObject({
  name: z.enum(SCENARIO_NAMES),
  /** The time from which all dates count back. Without it, the clock of the fake, to the minute. */
  at: z.iso.datetime().optional(),
});

/** Replaces all data and failures. Tokens, limits, the clock and the log stay. */
export const scenarioControl = (target: () => ScenarioTarget) => ({
  loadScenario: command(inputSchema, ({ name, at }) => {
    const { now, world, contents, stars, packages, failures } = target();
    const time = at === undefined ? Math.floor(now() / MINUTE) * MINUTE : Date.parse(at);
    const data = scenario(name, time);
    const { accounts, repositories, installations } = data;

    world.load(loadSchema.parse({ accounts, repositories, installations }));
    contents.clear();
    stars.clear();
    packages.clear();
    failures.clear();
    for (const content of data.contents) contents.put(contentSchema.parse(content));
    for (const input of data.stars) {
      const { repository, days, count } = starsSchema.parse(input);
      stars.put(repository, days, count);
    }
    for (const input of data.packages) packages.put(packageSchema.parse(input));
    for (const rule of data.failures) failures.add(failuresSchema.parse(rule));
    return { name, at: new Date(time).toISOString(), repositories: repositories.length };
  }),
});
