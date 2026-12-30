import { afterEach, beforeEach, expect, test } from "vitest";

import { OWNER } from "./app";
import { startFakeGithub, type FakeGithub } from "./server";

const NAME = `${OWNER.login}/first-app`;
const HISTORY = `/repos/${NAME}/stargazers/history`;
const SUNDAY = Date.parse("2026-11-29T00:00:00Z") / 1_000;
const WEEK = 7 * 86_400;

interface Week {
  readonly week: number;
  readonly total: number;
  readonly days: readonly number[];
}

let fake: FakeGithub;

beforeEach(async () => {
  fake = await startFakeGithub();
  // A Thursday.
  fake.control.setClock({ at: "2026-12-03T10:00:00Z" });
  const { id } = fake.control.state().repositories[0] ?? { id: 0 };
  fake.control.updateRepository({ id, createdAt: "2026-04-15T00:00:00Z" });
});
afterEach(() => fake.close());

const callApi = (path: string) =>
  fetch(new URL(path, fake.urls.api), {
    headers: { authorization: `Bearer ${fake.installationToken()}` },
  });
const weeks = async (search = "") => (await (await callApi(HISTORY + search)).json()) as Week[];
const count = async (): Promise<unknown> =>
  (await callApi(`/repos/${NAME}/stargazers/count`)).json();

test("gives weeks from the newest back to the creation, with days from Sunday", async () => {
  fake.control.setStars({
    repository: NAME,
    days: { "2026-11-29": 2, "2026-12-03": 5, "2026-11-28": 1, "2026-04-15": 4 },
  });
  const first = await weeks();
  const second = await weeks("?page=2");

  expect(first).toHaveLength(30);
  expect(first.slice(0, 3)).toEqual([
    { week: SUNDAY, total: 7, days: [2, 0, 0, 0, 5, 0, 0] },
    { week: SUNDAY - WEEK, total: 1, days: [0, 0, 0, 0, 0, 0, 1] },
    { week: SUNDAY - 2 * WEEK, total: 0, days: [0, 0, 0, 0, 0, 0, 0] },
  ]);
  // 2026-04-15 is a Wednesday, 33 weeks before.
  expect(second).toHaveLength(4);
  expect(second.at(-1)).toEqual({
    week: SUNDAY - 33 * WEEK,
    total: 4,
    days: [0, 0, 0, 4, 0, 0, 0],
  });
  expect(await count()).toEqual({ count: 12 });
});

test("links the next page until there is none", async () => {
  expect((await callApi(HISTORY)).headers.get("link")).toContain("page=2");
  expect((await callApi(`${HISTORY}?page=2`)).headers.get("link")).not.toContain('rel="next"');
  expect(await weeks("?page=3")).toEqual([]);
});

test("numbers outside the documented limits answer 422", async () => {
  for (const search of ["?per_page=31", "?per_page=0", "?page=101", "?page=x"]) {
    expect((await callApi(HISTORY + search)).status).toBe(422);
  }
  expect(await weeks("?per_page=2&page=100")).toEqual([]);
});

test("the week can start before or after midnight UTC", async () => {
  fake.control.setStars({ repository: NAME, days: { "2026-11-29": 2 } });
  for (const minutes of [-480, 480]) {
    fake.control.setStarWeeks({ offsetMinutes: minutes });
    expect((await weeks())[0]).toEqual({
      week: SUNDAY + minutes * 60,
      total: 2,
      days: [2, 0, 0, 0, 0, 0, 0],
    });
  }
});

test("a new star counts today, and a new week appears with the clock", async () => {
  fake.control.addStars({ repository: NAME, count: 3 });
  expect((await weeks())[0]).toMatchObject({ total: 3, days: [0, 0, 0, 0, 3, 0, 0] });
  fake.control.advanceClock({ ms: WEEK * 1_000 });
  fake.control.addStars({ repository: NAME });

  expect((await weeks()).slice(0, 2)).toMatchObject([
    { week: SUNDAY + WEEK, total: 1 },
    { week: SUNDAY, total: 3 },
  ]);
  expect(await count()).toEqual({ count: 4 });
});

test("the count can differ from the history", async () => {
  fake.control.setStars({ repository: NAME, days: { "2026-12-01": 118 }, count: 120 });

  expect(await count()).toEqual({ count: 120 });
  expect((await weeks())[0]).toMatchObject({ total: 118 });
});

test("the list of the people who starred is refused", async () => {
  expect((await callApi(`/repos/${NAME}/stargazers`)).status).toBe(403);
  expect(fake.control.requests({ kind: "stargazer_list" })).toHaveLength(1);
});
