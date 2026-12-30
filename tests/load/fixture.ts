import { sql } from "drizzle-orm";
import type { Database } from "@/platform/db";
import * as schema from "@/platform/db/schema";
import {
  createFactories,
  OWNER_LOGIN,
  utcDay,
  type AppRow,
  type Factories,
  type FactoryOptions,
  type ItemRow,
  type UserRow,
} from "@/tests/factories";
import { createRandom, type Random } from "@/tests/factories/random";
import { insertRows, signInOwner, writeRows } from "@/tests/factories/write";

/*
 * The expected load of architecture §8: 200 apps with 20,000 issues and pull requests, spread as in a real
 * account. A few apps have most of the activity. Every app is visible, because the overview is measured with
 * 200 of them. It has no sync history, no usage events, no documents and no star history.
 */

/** Rows by the name of the table in platform/db/schema/. They do not depend on the seed. */
export const LOAD_FIXTURE_COUNTS = {
  apps: 200,
  githubUsers: 2_000,
  activityItems: 20_000,
  appContributors: 1_060,
  releases: 817,
  milestones: 130,
  packages: 100,
  metricSnapshots: 17_550,
} as const;

const DAY_MS = 24 * 60 * 60 * 1_000;
/** The last apps are new: GitHub has given nothing yet but their names. */
const SYNCED_APPS = 195;
/** The apps after these have no issue and no pull request. */
const BUSY_APPS = 180;
/** App n has a share of 1/n^1.2 of all items: over 5,000 for the first, 10 for the last. */
const STEEPNESS = 1.2;
const SNAPSHOT_DAYS = 90;
const MAX_CONTRIBUTORS = 10;
const LONGEST_NAME = 100;
const LONGEST_TITLE = 256;

const DESCRIPTIONS = [
  "A small command-line tool",
  "一個用來整理個人專案的小工具",
  "أداة صغيرة لتنظيم المشاريع",
  "Инструмент для проверки ссылок",
  "Prüft Übersetzungen auf fehlende Schlüssel",
  "A library that reads and writes tables. ".repeat(8).trim(),
] as const;
const TITLES = [
  "Crash when the file is empty",
  "Add an option to skip hidden files",
  "Bump the version of a dependency",
  "搜尋結果沒有依照日期排序",
  "النص من اليمين إلى اليسار يظهر معكوسا",
  "Ошибка при чтении длинных путей",
  "Tippfehler in der Übersetzung für „Größe“",
  "The table does not keep its order after a refresh. "
    .repeat(LONGEST_TITLE)
    .slice(0, LONGEST_TITLE),
] as const;
const DISPLAY_NAMES = [
  "Test person",
  "測試使用者",
  "مستخدم تجريبي",
  "Тестовый пользователь",
] as const;
const LICENCES = ["MIT", "Apache-2.0", "GPL-3.0-only"] as const;

interface Tools {
  readonly make: Factories;
  readonly random: Random;
  /** A time that lies this many days, or fewer, before now, and not before `earliest`. */
  readonly within: (days: number, earliest?: Date) => Date;
  readonly now: Date;
}

/** `[0, 1, …, count - 1]` */
const indices = (count: number): number[] => Array.from({ length: count }, (_, index) => index);

/** Rows of one transaction. The pool ends a transaction after 10 seconds, also on a busy machine. */
const ROWS_PER_TRANSACTION = 4_000;

const parts = <T>(rows: readonly T[]): T[][] =>
  indices(Math.ceil(rows.length / ROWS_PER_TRANSACTION)).map((part) =>
    rows.slice(part * ROWS_PER_TRANSACTION, (part + 1) * ROWS_PER_TRANSACTION),
  );

export interface LoadFixtureOptions extends FactoryOptions {
  /** Only the first ones, with all that belongs to them. They are the busiest. */
  readonly apps?: number;
}

/** All rows, without a database. The same seed and time give the same rows. */
export function buildLoadFixture(options: LoadFixtureOptions) {
  const { now, seed = 1, apps: count = LOAD_FIXTURE_COUNTS.apps } = options;
  if (!Number.isInteger(count) || count < 1 || count > LOAD_FIXTURE_COUNTS.apps) {
    throw new RangeError(`The fixture has 1 to ${LOAD_FIXTURE_COUNTS.apps} apps.`);
  }
  const random = createRandom(seed);
  const within = (days: number, earliest?: Date): Date => {
    const from = Math.max(now.getTime() - days * DAY_MS, earliest?.getTime() ?? 0);
    return new Date(random.int(from, now.getTime()));
  };
  const tools: Tools = { make: createFactories(options), random, within, now };

  const githubUsers = buildUsers(tools);
  const named = indices(LOAD_FIXTURE_COUNTS.apps).map((index) => buildApp(tools, index));
  const activityItems = shareOut(LOAD_FIXTURE_COUNTS.activityItems, BUSY_APPS).flatMap(
    (count, index) => {
      const app = named[index];
      return app ? indices(count).map((n) => buildItem(tools, app, githubUsers, n + 1)) : [];
    },
  );
  const apps = withOpenIssues(named, activityItems);
  const synced = apps.slice(0, SYNCED_APPS);

  const all = {
    apps,
    githubUsers,
    activityItems,
    appContributors: synced.flatMap((app, index) =>
      buildContributors(tools, app, index, githubUsers),
    ),
    releases: synced.flatMap((app, index) => buildReleases(tools, app, index)),
    milestones: synced.flatMap((app, index) => buildMilestones(tools, app, index)),
    packages: synced
      .filter((_app, index) => index % 2 === 0)
      .concat(synced.slice(0, 2))
      .map((app, index) => buildPackage(tools, app, index)),
    metricSnapshots: synced.flatMap((app) => buildSnapshots(tools, app)),
  };
  if (count === apps.length) return all;
  const kept = apps.slice(0, count);
  const ids = new Set(kept.map(({ id }) => id));
  const ofKept = <Row extends { appId: string }>(rows: readonly Row[]) =>
    rows.filter(({ appId }) => ids.has(appId));
  return {
    apps: kept,
    githubUsers,
    activityItems: ofKept(all.activityItems),
    appContributors: ofKept(all.appContributors),
    releases: ofKept(all.releases),
    milestones: ofKept(all.milestones),
    packages: ofKept(all.packages),
    metricSnapshots: ofKept(all.metricSnapshots),
  };
}

export type LoadFixture = ReturnType<typeof buildLoadFixture>;

/**
 * Writes the fixture and returns its rows. The database must be migrated and empty, and its name must start
 * with `test_`; every other one is refused before the first write.
 */
export async function loadFixture(
  database: Database,
  options: LoadFixtureOptions,
): Promise<LoadFixture> {
  await assertEmptyTestDatabase(database);
  const fixture = buildLoadFixture(options);
  const [owner] = fixture.githubUsers;
  if (!owner) throw new Error("The fixture has no owner.");
  const { githubUserId, login, displayName, avatarUrl } = owner;
  await signInOwner(database, { githubUserId, login, displayName, avatarUrl });

  await writeRows(database, async (transaction) => {
    await insertRows(transaction, schema.apps, fixture.apps);
    await insertRows(transaction, schema.githubUsers, fixture.githubUsers);
  });
  for (const items of parts(fixture.activityItems)) {
    await writeRows(database, (transaction) =>
      insertRows(transaction, schema.activityItems, items),
    );
  }
  await writeRows(database, async (transaction) => {
    await insertRows(transaction, schema.appContributors, fixture.appContributors);
    await insertRows(transaction, schema.releases, fixture.releases);
    await insertRows(transaction, schema.milestones, fixture.milestones);
    await insertRows(transaction, schema.packages, fixture.packages);
  });
  for (const snapshots of parts(fixture.metricSnapshots)) {
    await writeRows(database, (transaction) =>
      insertRows(transaction, schema.metricSnapshots, snapshots),
    );
  }
  return fixture;
}

const TEST_DATABASE = /^test_./;

/** The name comes from the server, so an address that leads elsewhere is found as well. */
async function assertEmptyTestDatabase(database: Database): Promise<void> {
  const [found] = await database
    .select({
      name: sql<string>`current_database()`,
      hasRows: sql<boolean>`exists (select from ${schema.apps})
        or exists (select from ${schema.githubUsers})
        or exists (select from ${schema.ownerProfile})`,
    })
    .from(sql`(values (1)) as one`);
  if (!found || !TEST_DATABASE.test(found.name)) {
    throw new Error("This is not a test database: its name does not start with test_.");
  }
  if (found.hasRows) throw new Error("The test database is not empty.");
}

/** Whole shares that fall as 1/n^STEEPNESS and add up to `total`. The first takes what rounding leaves. */
function shareOut(total: number, parts: number): number[] {
  const weights = indices(parts).map((index) => (index + 1) ** -STEEPNESS);
  const sum = weights.reduce((all, weight) => all + weight, 0);
  const shares = weights.map((weight) => Math.floor((total * weight) / sum));
  const rest = total - shares.reduce((all, share) => all + share, 0);
  return shares.map((share, index) => (index === 0 ? share + rest : share));
}

/** The owner first, then people and a few bots. */
function buildUsers({ make, random }: Tools): UserRow[] {
  return indices(LOAD_FIXTURE_COUNTS.githubUsers).map((index) => {
    if (index === 0) return make.githubUser({ login: OWNER_LOGIN });
    const displayName = random.chance(0.4) ? null : random.pick(DISPLAY_NAMES);
    return make.githubUser({ displayName, isBot: index % 100 === 0 });
  });
}

function buildApp({ make, random, within, now }: Tools, index: number): AppRow {
  const syncSlot = index / LOAD_FIXTURE_COUNTS.apps;
  if (index >= SYNCED_APPS) {
    const unknown = { stars: null, forks: null, openIssues: null, contributors: null };
    return make.app({
      ...unknown,
      commits: null,
      lastCommitAt: null,
      lastSyncedAt: null,
      syncSlot,
    });
  }
  const values: Partial<AppRow> = {
    isPrivate: index % 5 === 4,
    isArchived: index % 20 === 19,
    description: random.chance(0.2) ? null : random.pick(DESCRIPTIONS),
    topics: random.chance(0.5) ? [] : ["cli", "typescript", "self-hosted"],
    licence: random.chance(0.2) ? null : random.pick(LICENCES),
    stars: Math.floor(random.int(0, 5_000) / (index + 1)),
    forks: Math.floor(random.int(0, 500) / (index + 1)),
    contributors: random.int(1, 60),
    commits: random.int(1, 2_000),
    lastCommitAt: within(400),
    configStatus: index % 25 === 3 ? "maintained" : null,
    lastSyncedAt: within(0.01),
    nextSyncAt: new Date(now.getTime() + random.int(1, 15) * 60_000),
    syncSlot,
  };
  // Three failures in a row are the sync error state (FR-8).
  const failed: Partial<AppRow> = { consecutiveFailures: 3, lastErrorCode: "github_error" };
  const app = make.app({ ...values, ...(index % 30 === 7 ? failed : {}) });
  return index % 25 === 0 ? { ...app, name: app.name.padEnd(LONGEST_NAME, "-long-name") } : app;
}

function buildItem(
  { make, random, within }: Tools,
  app: AppRow,
  users: readonly UserRow[],
  number: number,
): ItemRow {
  const kind = random.chance(0.4) ? "pull_request" : "issue";
  const isOpen = random.chance(0.2);
  const closedState = kind === "pull_request" && random.chance(0.8) ? "merged" : "closed";
  const state = isOpen ? "open" : closedState;
  // Closed items stay for 90 days (architecture §6), open ones as long as they are open.
  const openedAt = within(isOpen ? 700 : 90);
  const lastActivityAt = within(700, openedAt);
  const between = () => new Date(random.int(openedAt.getTime(), lastActivityAt.getTime()));
  const isDraft = isOpen && kind === "pull_request" && random.chance(0.2);
  return make.activityItem(app, {
    kind,
    number,
    title: random.pick(TITLES),
    authorId: pickAuthor(random, users),
    state,
    isDraft,
    openedAt,
    readyAt: kind === "pull_request" && !isDraft && random.chance(0.3) ? between() : null,
    closedAt: isOpen ? null : lastActivityAt,
    mergedAt: state === "merged" ? lastActivityAt : null,
    firstOwnerResponseAt: random.chance(0.6) ? between() : null,
    lastActivityAt,
    isFirstTime: random.chance(0.1),
  });
}

/** A tenth are the owner's, a few belong to deleted accounts, and some people are far more active. */
function pickAuthor(random: Random, users: readonly UserRow[]): number | null {
  if (random.chance(0.03)) return null;
  const last = random.chance(0.5) ? 50 : users.length - 1;
  const author = users[random.chance(0.1) ? 0 : random.int(1, last)];
  return author?.githubUserId ?? null;
}

function withOpenIssues(apps: readonly AppRow[], items: readonly ItemRow[]): AppRow[] {
  const open = Map.groupBy(
    items.filter((item) => item.kind === "issue" && item.state === "open"),
    (item) => item.appId,
  );
  return apps.map((app, index) =>
    index < SYNCED_APPS ? { ...app, openIssues: open.get(app.id)?.length ?? 0 } : app,
  );
}

/** 1 to 10 people, the owner first. Neighbouring apps share some of them. */
function buildContributors({ make }: Tools, app: AppRow, index: number, users: readonly UserRow[]) {
  return indices(1 + (index % MAX_CONTRIBUTORS)).flatMap((place) => {
    const user = users[place === 0 ? 0 : index + place];
    return user
      ? [make.appContributor(app, user, { rank: place + 1, commits: 500 - place * 50 })]
      : [];
  });
}

/** None for every fourth app, otherwise 1 to 10. */
function buildReleases({ make, random, within }: Tools, app: AppRow, index: number) {
  return indices(index % 4 === 0 ? 0 : 1 + (index % 10)).map((place) =>
    make.release(app, {
      tag: `v1.${place}.0`,
      publishedAt: within(500),
      isPrerelease: random.chance(0.15),
    }),
  );
}

function buildMilestones({ make, random, now }: Tools, app: AppRow, index: number) {
  return indices(index % 3 === 0 ? 2 : 0).map((place) =>
    make.milestone(app, {
      number: place + 1,
      progress: random.int(0, 100),
      dueOn: place === 0 ? null : new Date(now.getTime() + random.int(1, 90) * DAY_MS),
    }),
  );
}

function buildPackage({ make, random }: Tools, app: AppRow, index: number) {
  return make.package(app, {
    registry: index % 3 === 0 ? "pypi" : "npm",
    lookupStatus: app.isPrivate
      ? "private_not_checked"
      : random.pick(["found", "found", "found", "not_published", "failed", "pending"]),
  });
}

/** One row a day. A tenth have a number that GitHub did not give. */
function buildSnapshots({ make, random, now }: Tools, app: AppRow) {
  return indices(SNAPSHOT_DAYS).map((age) =>
    make.metricSnapshot(app, {
      day: utcDay(new Date(now.getTime() - age * DAY_MS)),
      stars: Math.max(0, (app.stars ?? 0) - age),
      contributors: random.chance(0.1) ? null : app.contributors,
    }),
  );
}
