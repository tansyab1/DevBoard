import { getTableColumns, getTableName } from "drizzle-orm";
import type { PgTable } from "drizzle-orm/pg-core";
import { describe, expect, it } from "vitest";
import * as schema from "@/platform/db/schema";
import { buildLoadFixture, LOAD_FIXTURE_COUNTS } from "@/tests/load/fixture";
import { createFactories } from ".";

/*
 * Without a database, so that `pnpm check` stays quick. tests/integration/factories.test.ts writes the same
 * rows to PostgreSQL, which checks every constraint.
 */

const NOW = new Date("2026-03-01T12:00:00.000Z");

/** One row of every factory, in an order that PostgreSQL would accept. */
function oneOfEach(options: Parameters<typeof createFactories>[0]): readonly [PgTable, object][] {
  const make = createFactories(options);
  const app = make.app();
  const user = make.githubUser();
  const item = make.activityItem(app, { authorId: user.githubUserId });
  const run = make.syncRun();
  return [
    [schema.ownerProfile, make.ownerProfile()],
    [schema.apps, app],
    [schema.grantedRepositories, make.grantedRepository(app)],
    [schema.syncRuns, run],
    [schema.syncRunItems, make.syncRunItem(run, app)],
    [schema.githubUsers, user],
    [schema.activityItems, item],
    [schema.inboxDismissals, make.inboxDismissal(item)],
    [schema.appContributors, make.appContributor(app, user)],
    [schema.repoDocuments, make.repoDocument(app)],
    [schema.milestones, make.milestone(app)],
    [schema.releases, make.release(app)],
    [schema.packages, make.package(app)],
    [schema.metricSnapshots, make.metricSnapshot(app)],
    [schema.starHistoryDays, make.starHistoryDay(app)],
    [schema.starBackfills, make.starBackfill(app)],
    [schema.usageEvents, make.usageEvent()],
  ];
}

describe("the factories", () => {
  it.each(
    oneOfEach({ now: NOW }).map(([table, row]) => [getTableName(table), table, row] as const),
  )(
    "%s: names every column, so that no default of the database brings in a clock or chance",
    (_name, table, row) => {
      const columns = getTableColumns(table);
      expect(Object.keys(row).toSorted()).toEqual(Object.keys(columns).toSorted());
      for (const [key, value] of Object.entries(row)) {
        expect(value, key).not.toBeUndefined();
        if (columns[key]?.notNull) expect(value, key).not.toBeNull();
      }
    },
  );

  it("give the same rows for the same seed and time, and others for another seed", () => {
    expect(oneOfEach({ now: NOW, seed: 7 })).toEqual(oneOfEach({ now: NOW, seed: 7 }));
    const [first, second] = [1, 2].map((seed) => createFactories({ now: NOW, seed }).app());
    expect(first?.id).not.toBe(second?.id);
    expect(first?.githubRepoId).not.toBe(second?.githubRepoId);
    expect(first?.name).not.toBe(second?.name);
  });

  it("give a new row at each call", () => {
    const make = createFactories({ now: NOW });
    const made = Array.from({ length: 50 }, () => make.app());
    for (const key of ["id", "githubRepoId", "name"] as const) {
      expect(new Set(made.map((app) => app[key])).size, key).toBe(50);
    }
  });

  it("refuse a seed that would share IDs with another one", () => {
    for (const seed of [-1, 1.5, Number.NaN, 1_000_000]) {
      expect(() => createFactories({ now: NOW, seed })).toThrow(RangeError);
    }
  });

  it("take every given value, and set what must go with it", () => {
    const make = createFactories({ now: NOW });
    expect(make.app({ description: "A text", stars: null })).toMatchObject({
      description: "A text",
      stars: null,
    });
    expect(make.app({ visibility: "hidden" }).hiddenAt).toEqual(NOW);
    const app = make.app();
    expect(make.activityItem(app, { state: "closed" })).toMatchObject({
      closedAt: NOW,
      mergedAt: null,
    });
    expect(make.activityItem(app, { state: "merged" })).toMatchObject({
      kind: "pull_request",
      closedAt: NOW,
      mergedAt: NOW,
    });
    expect(make.package(app, { lookupStatus: "private_not_checked" }).latestVersion).toBeNull();
  });

  it("name nobody: every login is one that GitHub refuses, every address one that cannot exist", () => {
    const make = createFactories({ now: NOW });
    // GitHub allows no two hyphens in a row.
    expect(make.app().ownerLogin).toContain("--");
    expect(make.githubUser().login).toContain("--");
    expect(make.ownerProfile().login).toContain("--");
    const text = JSON.stringify([
      oneOfEach({ now: NOW }).map(([, row]) => row),
      buildLoadFixture({ now: NOW }),
    ]);
    const hosts = new Set([...text.matchAll(/https?:\/\/([^/"]+)/g)].map((match) => match[1]));
    // RFC 2606 reserves `.example`.
    expect([...hosts]).toEqual(["github.example"]);
  });
});

describe("the load fixture", () => {
  const fixture = buildLoadFixture({ now: NOW });

  it("the fixture has the documented counts", () => {
    const counts = Object.fromEntries(
      Object.entries(fixture).map(([table, list]) => [table, list.length]),
    );
    expect(counts).toEqual(LOAD_FIXTURE_COUNTS);
    expect(counts).toMatchObject({ apps: 200, activityItems: 20_000 });
  });

  it("is the same for the same seed and time, and another one for another seed", () => {
    expect(buildLoadFixture({ now: NOW })).toEqual(fixture);
    expect(buildLoadFixture({ now: NOW, seed: 2 })).not.toEqual(fixture);
  });

  it("a smaller one has the first apps with all that belongs to them", () => {
    const small = buildLoadFixture({ now: NOW, apps: 50 });
    const ids = new Set(small.apps.map(({ id }) => id));
    expect(small.apps).toEqual(fixture.apps.slice(0, 50));
    expect(small.githubUsers).toEqual(fixture.githubUsers);
    for (const table of [
      "activityItems",
      "appContributors",
      "releases",
      "milestones",
      "packages",
      "metricSnapshots",
    ] as const) {
      expect(small[table].length, table).toBeGreaterThan(0);
      expect(small[table], table).toEqual(fixture[table].filter(({ appId }) => ids.has(appId)));
    }
  });

  it("50 apps have what makes a row of the overview long", () => {
    const { apps, releases } = buildLoadFixture({ now: NOW, apps: 50 });
    expect(Math.max(...apps.map(({ name }) => name.length))).toBe(100);
    expect(
      apps.filter(({ description }) => (description?.length ?? 0) > 200).length,
    ).toBeGreaterThan(0);
    expect(new Set(releases.map(({ appId }) => appId)).size).toBeGreaterThan(30);
    expect(apps.some(({ consecutiveFailures }) => consecutiveFailures === 3)).toBe(true);
  });

  it("some apps have much activity, many have little, and some have none", () => {
    const perApp = new Map(fixture.apps.map((app) => [app.id, { all: 0, open: 0 }]));
    for (const item of fixture.activityItems) {
      const app = perApp.get(item.appId);
      if (!app) throw new Error("An item has no app.");
      app.all += 1;
      app.open += item.state === "open" ? 1 : 0;
    }
    const all = [...perApp.values()].map((app) => app.all).toSorted((a, b) => b - a);
    // Architecture §8: a typical large repository has 500 open items.
    expect(Math.max(...[...perApp.values()].map((app) => app.open))).toBeGreaterThanOrEqual(500);
    expect(all[100]).toBeLessThan(50);
    expect(all.filter((count) => count === 0).length).toBeGreaterThanOrEqual(10);
  });

  it("has missing values, long names and text that is not Latin", () => {
    const { apps, activityItems, githubUsers } = fixture;
    for (const key of ["description", "licence", "stars", "commits", "lastSyncedAt"] as const) {
      const missing = apps.filter((app) => app[key] === null).length;
      expect(missing, key).toBeGreaterThan(0);
      expect(missing, key).toBeLessThan(100);
    }
    expect(activityItems.some((item) => item.authorId === null)).toBe(true);
    // The limits of GitHub.
    expect(Math.max(...apps.map((app) => app.name.length))).toBe(100);
    expect(Math.max(...activityItems.map((item) => item.title.length))).toBe(256);
    for (const texts of [
      apps.map((app) => app.description),
      activityItems.map((item) => item.title),
      githubUsers.map((user) => user.displayName),
    ]) {
      expect(texts.some((text) => /\p{Script=Han}/u.test(text ?? ""))).toBe(true);
      expect(texts.some((text) => /\p{Script=Arabic}/u.test(text ?? ""))).toBe(true);
    }
  });

  it("is in order: nothing is later than now or ends before it starts", () => {
    const wrong = fixture.activityItems.filter((item) => {
      const inside = [item.readyAt, item.firstOwnerResponseAt, item.closedAt].filter(
        (time) => time !== null,
      );
      const times = [item.openedAt, ...inside, item.lastActivityAt].map(Number);
      const isInside = times.every(
        (time) => time >= +item.openedAt && time <= +item.lastActivityAt,
      );
      return !isInside || item.lastActivityAt > NOW;
    });
    expect(wrong).toEqual([]);
  });

  it("counts the open issues of each app as GitHub would", () => {
    const open = Map.groupBy(
      fixture.activityItems.filter((item) => item.state === "open" && item.kind === "issue"),
      (item) => item.appId,
    );
    for (const app of fixture.apps.filter((synced) => synced.lastSyncedAt)) {
      expect(app.openIssues).toBe(open.get(app.id)?.length ?? 0);
    }
  });
});
