/**
 * Stars by day: the history that DevBoard reads for its chart, and the current count.
 *
 * Sources, read on 2026-12-24:
 * - https://docs.github.com/en/rest/activity/starring#get-repository-star-history
 * - https://docs.github.com/en/rest/activity/starring#get-stargazer-count
 * - https://docs.github.com/en/rest/authentication/permissions-required-for-github-apps
 *
 * Documented: weeks newest first back to the week of the creation, `days` from Sunday, zeros for a
 * week without stars, at most 30 weeks a page and 100 pages, and that a week need not start at
 * midnight UTC. Not documented, so T-136 compares it: how far a week can start from midnight, that
 * numbers outside the limits answer 422, and how the history treats stars that were taken back.
 */
import { z } from "zod";

import { paginate, type Repository, type World } from "./app";
import { command } from "./failures";
import { problem, type Answer, type Now } from "./limits";
import { repositoryRef, type Contents, type RepositoryRef } from "./contents";
import type { Call, Route } from "./server";

const SECOND = 1_000;
const MINUTE = 60 * SECOND;
const DAY = 86_400_000;
const DAYS_OF_WEEK = 7;
const WEEK = DAYS_OF_WEEK * DAY;
/** 1970-01-04, the first Sunday. */
const FIRST_SUNDAY = 3 * DAY;
const MOST_WEEKS = 30;
const MOST_PAGES = 100;
const HALF_DAY_MINUTES = 720;

const amount = z.int().nonnegative();
export const starsSchema = z.strictObject({
  repository: repositoryRef,
  /** New stars by calendar day, for example `{ "2026-12-01": 3 }`. */
  days: z.record(z.iso.date(), amount),
  /** The current number. Without it, the sum of the days. */
  count: amount.optional(),
});
const addSchema = z.strictObject({
  repository: repositoryRef,
  count: z.int().positive().default(1),
  /** Without it, the day of the clock. */
  day: z.iso.date().optional(),
});

type Days = Readonly<Record<string, number>>;

const dayOf = (time: number): string => new Date(time).toISOString().slice(0, 10);
const sundayOf = (time: number): number =>
  Math.floor((time - FIRST_SUNDAY) / WEEK) * WEEK + FIRST_SUNDAY;

export class Stars {
  readonly #now: Now;
  readonly #world: World;
  readonly #contents: Contents;
  #days: ReadonlyMap<number, Days> = new Map();
  /** How far a week starts from midnight UTC. */
  #weekOffset = 0;

  constructor(now: Now, world: World, contents: Contents) {
    this.#now = now;
    this.#world = world;
    this.#contents = contents;
  }

  clear(): void {
    this.#days = new Map();
    this.#weekOffset = 0;
  }

  startWeeksAt(minutes: number): void {
    this.#weekOffset = minutes * MINUTE;
  }

  put(ref: RepositoryRef, days: Days, count?: number): void {
    const { id, updatedAt } = this.#contents.repository(ref);
    const sum = Object.values(days).reduce((total, stars) => total + stars, 0);
    this.#days = new Map(this.#days).set(id, days);
    this.#world.updateRepository({ id, stars: count ?? sum, updatedAt });
  }

  add(ref: RepositoryRef, count: number, day = dayOf(this.#now())): void {
    const { id, stars } = this.#contents.repository(ref);
    const days = this.#days.get(id) ?? {};
    this.put(ref, { ...days, [day]: (days[day] ?? 0) + count }, stars + count);
  }

  /** All weeks, newest first. A star before the creation makes the history longer. */
  weeks({ id, createdAt }: Repository) {
    const days = this.#days.get(id) ?? {};
    const known = Object.keys(days).map((day) => Date.parse(day));
    const first = sundayOf(Math.min(Date.parse(createdAt), ...known));
    const last = sundayOf(this.#now());
    const length = Math.max(0, Math.round((last - first) / WEEK) + 1);
    return Array.from({ length }, (_, age) => {
      const sunday = last - age * WEEK;
      const counts = Array.from(
        { length: DAYS_OF_WEEK },
        (_day, index) => days[dayOf(sunday + index * DAY)] ?? 0,
      );
      return {
        week: (sunday + this.#weekOffset) / SECOND,
        total: counts.reduce((total, stars) => total + stars, 0),
        days: counts,
      };
    });
  }
}

const isWithin = (text: string | undefined, most: number): boolean =>
  text === undefined || (/^\d{1,4}$/.test(text) && Number(text) >= 1 && Number(text) <= most);

function getHistory(stars: Stars, repository: Repository, call: Call): Answer {
  const { per_page: size, page } = call.query;
  if (!isWithin(size, MOST_WEEKS) || !isWithin(page, MOST_PAGES)) {
    return problem(422, "Validation Failed");
  }
  const { items, headers } = paginate(stars.weeks(repository), call);
  return { status: 200, headers, body: items };
}

export function starRoutes(stars: Stars): readonly Route[] {
  const route = (
    path: string,
    kind: string,
    answer: (repository: Repository, call: Call) => Answer,
  ): Route => ({
    service: "api",
    method: "GET",
    path: `/repos/{owner}/{repo}/stargazers${path}`,
    kind,
    permission: "metadata",
    handle: (call) => (call.repository ? answer(call.repository, call) : problem(404, "Not Found")),
  });
  return [
    route("/history", "star_history", (repository, call) => getHistory(stars, repository, call)),
    route("/count", "star_count", (repository) => ({
      status: 200,
      body: { count: repository.stars },
    })),
    // Needs write access to the contents, which DevBoard never has. The log shows who asks anyway.
    route("", "stargazer_list", () => problem(403, "Resource not accessible by integration")),
  ];
}

export const starControl = (stars: () => Stars) => ({
  setStars: command(starsSchema, ({ repository, days, count }) =>
    stars().put(repository, days, count),
  ),
  /** New stars, in the history and in the count. */
  addStars: command(addSchema, ({ repository, count, day }) => stars().add(repository, count, day)),
  /** Lets all weeks start before or after midnight UTC. */
  setStarWeeks: command(
    z.strictObject({ offsetMinutes: z.int().min(-HALF_DAY_MINUTES).max(HALF_DAY_MINUTES) }),
    ({ offsetMinutes }) => stars().startWeeksAt(offsetMinutes),
  ),
});
