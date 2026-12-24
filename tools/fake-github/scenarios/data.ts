/** The form of a scenario, and what several of them use. All people and repositories are invented. */
import type { z } from "zod";

import { INSTALLATION_ID, OWNER, VISITOR, type loadSchema } from "../app";
import type { contentSchema } from "../contents";
import type { failuresSchema } from "../failures";
import type { packageSchema } from "../registries";
import type { starsSchema } from "../stars";

type LoadInput = z.input<typeof loadSchema>;
export type RepositoryInput = NonNullable<LoadInput["repositories"]>[number];
export type ContentInput = z.input<typeof contentSchema>;
export type ItemInput = NonNullable<ContentInput["items"]>[number];
export type StarsInput = z.input<typeof starsSchema>;

export interface Scenario {
  readonly accounts: NonNullable<LoadInput["accounts"]>;
  readonly repositories: readonly RepositoryInput[];
  readonly installations: NonNullable<LoadInput["installations"]>;
  readonly contents: readonly ContentInput[];
  readonly stars: readonly StarsInput[];
  readonly packages: readonly z.input<typeof packageSchema>[];
  readonly failures: readonly z.input<typeof failuresSchema>[];
}

const HOUR = 3_600_000;
export const DAY = 24 * HOUR;

/** The moment that is this long before the time of the scenario. */
export const before = (at: number, days: number, hours = 0): string =>
  new Date(at - days * DAY - hours * HOUR).toISOString().replace(/\.\d+Z$/, "Z");
export const dayBefore = (at: number, days: number): string => before(at, days).slice(0, 10);

/** An owner with one installation and nothing else. */
export const base = (login = OWNER.login): Scenario => ({
  accounts: [{ ...OWNER, login, name: "Demo Owner" }, VISITOR],
  repositories: [],
  installations: [{ id: INSTALLATION_ID, account: login }],
  contents: [],
  stars: [],
  packages: [],
  failures: [],
});
