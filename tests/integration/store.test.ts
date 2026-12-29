import { eq, sql, type SQL } from "drizzle-orm";
import { Client } from "pg";
import { describe, expect, onTestFinished, test, vi } from "vitest";
import { storeDocuments } from "@/features/repo-content/application/ports/store-documents";
import type { SyncedItem, SyncResult, SyncStart } from "@/features/sync/infrastructure/store";
import { readOpenItems, readSyncStart, storeSync } from "@/features/sync/infrastructure/store";
import { openDatabase, type Database } from "@/platform/db";
import { writeWithLock } from "@/platform/db/instance-lock";
import { errorCode } from "@/platform/db/migration-error";
import * as schema from "@/platform/db/schema";
import { createGateway } from "@/platform/github/gateway";
import { readActivity } from "@/platform/github/graphql";
import { createPauseRecorder, createProbe } from "@/platform/github/probe";
import * as reads from "@/platform/github/reads";
import { createOutboundFetch } from "@/platform/http/outbound";
import { createLogger } from "@/platform/logging";
import { MAX_SOURCE_BYTES, RENDERER_VERSION } from "@/platform/markdown";
import * as race from "@/tests/support/deletion-race";
import { startFakeGithub } from "@/tools/fake-github/server";
import { setupPostgres, type TestDatabase } from "./support/postgres";
import { proxyTo, type CleanUps } from "./support/proxy";
import { insertApp, present } from "./support/schema";

const { activityItems, apps, githubUsers, httpValidators, milestones, packages, releases } = schema;
const GENERATION = 3;
const OWNER = "some-owner";
const PAGE = `https://github.com/${OWNER}/app`;
const UNCHANGED = { isChanged: false } as const;
const STORED = { outcome: "stored" };
const ended = (value: object) => ({ status: "fulfilled", value });
const discarded = (reason: string) => ({ outcome: "discarded", reason });
const tag = (etag: string | null, lastModified: Date | null = null) => ({ etag, lastModified });
const at = (time: string) => new Date(`2026-12-${time}Z`);
/** The largest value of the column type `integer`. */
const MOST = 2_147_483_647;
const upTo = (count: number) => Array.from({ length: count }, (_, index) => index + 1);
const postgres = setupPostgres();

/** A database with one app that was never synced, and the start of its first sync. */
async function oneApp(values: Parameters<typeof insertApp>[1] = {}) {
  const database = await postgres.createDatabase();
  await database.owner
    .update(schema.instanceState)
    .set({ status: "active", dataGeneration: GENERATION });
  const appId = await insertApp(database, { name: "app", ...values });
  return { database, ...database, appId, start: await startOf(database.app, appId) };
}
const startOf = async (db: Database, appId: string) => present(await readSyncStart(db, appId));
const laterThan = (start: SyncStart) => ({ ...start, startedAt: new Date(+start.startedAt + 1) });

const USER = { avatarUrl: null, isBot: false };
const person = (id: number, more = {}) => ({ id, login: `person--${id}`, ...USER, ...more });
const userRow = (id: number) => ({ githubUserId: id, login: `person--${id}`, ...USER });
const OPEN = { kind: "issue", state: "open", isDraft: false } as const;
const TIMES = { openedAt: at("01T10:00:00"), updatedAt: at("02T10:00:00") };
const item = (number: number, more: Partial<SyncedItem> = {}): SyncedItem => ({
  ...{ ...OPEN, ...TIMES, closedAt: null, mergedAt: null, author: person(number) },
  ...{ number, title: `Item ${number}`, url: `${PAGE}/issues/${number}`, ...more },
});
const release = (id: number, more: Partial<reads.Release> = {}): reads.Release => ({
  ...{ id, tag: `v${id}`, publishedAt: new Date(+at("01T10:00:00") + id), isPrerelease: false },
  ...{ notes: null, areNotesTooLarge: false, url: `${PAGE}/releases/tag/v${id}`, ...more },
});
const milestone = (number: number, more: Partial<reads.Milestone> = {}): reads.Milestone => ({
  ...{ id: number, number, title: `Milestone ${number}`, url: `${PAGE}/milestone/${number}` },
  ...{ dueOn: null, openIssues: 1, closedIssues: 3, ...more },
});
/** What the columns of `apps` with the same names get. */
const SHOWN = {
  ...{ description: "An app", topics: ["one", 'tw"o,{}'], licence: "MIT", stars: 7, forks: 2 },
  homepageUrl: "https://example.com/",
};
const facts = (more: object = {}) => ({
  ...{ id: 1, owner: OWNER, name: "app", isPrivate: false, isArchived: false, ...SHOWN },
  ...{ pushedAt: at("01T10:00:00"), ...more },
});
const CHANGED = { isChanged: true } as const;
const changed = <T>(data: T, validator = tag("new")) => ({ ...CHANGED, data, validator });

/** A sync that found nothing new, unless `parts` say more. */
const quiet = (parts: Partial<SyncResult> = {}): SyncResult => ({
  repository: UNCHANGED,
  issues: { probe: UNCHANGED, changedSince: null, items: [] },
  releases: UNCHANGED,
  ...parts,
});
const found = (items: readonly SyncedItem[], more: Partial<SyncResult["issues"]> = {}) =>
  quiet({ issues: { probe: UNCHANGED, changedSince: null, items, ...more } });
const BRANCH = { lastCommitAt: at("03T10:00:00"), commits: 12, openIssues: 5 };
const MERGED = { kind: "pull_request", state: "merged", mergedAt: at("02T09:00:00") } as const;
const DRAFT = { kind: "pull_request", isDraft: true, author: null } as const;
/** A sync that found something new in every part. */
const full = (): SyncResult => ({
  ...found([item(1), item(2, DRAFT), item(3, MERGED)], { probe: changed(item(1)) }),
  repository: changed(facts(), tag(null, at("01T10:00:01"))),
  branch: BRANCH,
  releases: changed([release(2, { notes: "**Bold**" }), release(1)]),
  milestones: changed([milestone(1)]),
});

const TABLES = { apps, httpValidators, milestones, releases, githubUsers, activityItems, packages };
type Rows = Record<string, readonly Record<string, unknown>[]>;
/** Every row that a sync can touch, in a fixed order. */
async function everything({ owner }: Pick<TestDatabase, "owner">): Promise<Rows> {
  const all: Rows = {};
  for (const [name, table] of Object.entries(TABLES)) {
    const rows = owner.execute<{ row: Record<string, unknown> }>(
      sql`select to_jsonb(t) as row from ${table} t order by to_jsonb(t)::text`,
    );
    all[name] = (await rows).rows.map(({ row }) => row);
  }
  return all;
}
const EMPTY = Object.fromEntries(Object.keys(TABLES).map((name) => [name, []]));
const appOf = async ({ owner }: Pick<TestDatabase, "owner">, appId: string) =>
  present((await owner.select().from(apps).where(eq(apps.id, appId)))[0]);
const itemsOf = ({ owner }: Pick<TestDatabase, "owner">) =>
  owner.select().from(activityItems).orderBy(activityItems.kind, activityItems.number);
const setValidators = ({ owner }: TestDatabase, appId: string, ...resources: string[]) =>
  owner
    .insert(httpValidators)
    .values(resources.map((resource) => ({ appId, resource, ...tag("old", at("01T10:00:00")) })));

const behind = async (db: TestDatabase, holder: Pick<Database, "execute">, work: Waiting) =>
  race.waitBehind(db.owner, await race.backendOf(holder), work, "wait for the other one");
type Waiting = race.Tracked<unknown>;
/** Stores, and lets `other` start and wait for it before the commit. Gives the end of both. */
async function whileStoring(
  database: TestDatabase,
  start: SyncStart,
  result: SyncResult,
  other: () => Promise<unknown>,
) {
  let waiting: Waiting | undefined;
  const store = await storeSync(database.app, start, result, async (transaction) => {
    waiting = race.track(other());
    await behind(database, transaction, waiting);
  });
  return { store, other: await present(waiting).settled };
}

describe("what a sync stores", () => {
  test("the start gives the app, the generations and the time of the database", async () => {
    const times = { lastSyncedAt: at("01T10:00:00"), lastFullSyncAt: at("01T09:00:00") };
    const { database, app, owner, appId } = await oneApp({ ...times, syncGeneration: 4 });
    await setValidators(database, appId, "issues");
    const query = sql<number>`(extract(epoch from clock_timestamp()) * 1000)::float8`;
    const now = async () => present((await owner.select({ ms: query }).from(apps))[0]).ms;
    const [before, start, after] = [await now(), await startOf(app, appId), await now()];
    expect(start).toEqual({
      ...times,
      appId,
      githubRepoId: (await appOf(database, appId)).githubRepoId,
      repository: { owner: OWNER, name: "app" },
      isPrivate: false,
      startedAt: expect.any(Date) as Date,
      syncGeneration: 4,
      dataGeneration: GENERATION,
      validators: { issues: tag("old", at("01T10:00:00")) },
    });
    expect(start.startedAt.getTime()).toBeGreaterThanOrEqual(Math.floor(before));
    expect(start.startedAt.getTime()).toBeLessThanOrEqual(after);
  });

  test("nothing starts for a hidden or a missing app, or without an owner", async () => {
    const { app, owner, appId } = await oneApp();
    expect(await readSyncStart(app, crypto.randomUUID())).toBeNull();
    await owner.update(apps).set({ visibility: "hidden", hiddenAt: sql`now()` });
    expect(await readSyncStart(app, appId)).toBeNull();
    await owner.update(apps).set({ visibility: "visible", hiddenAt: null });
    expect(await readSyncStart(app, appId)).not.toBeNull();
    await owner.update(schema.instanceState).set({ status: "unconfigured" });
    expect(await readSyncStart(app, appId)).toBeNull();
  });

  test("every part is stored, and nothing that belongs to other tasks", async () => {
    const { database, app, owner, appId, start } = await oneApp();
    const before = await appOf(database, appId);
    expect(await storeSync(app, start, full())).toEqual(STORED);
    // The number of contributors, the result of the sync and the settings of the file have other writers.
    expect(await appOf(database, appId)).toEqual({
      ...before,
      ...{ ...SHOWN, ...BRANCH, lastSyncedAt: start.startedAt },
    });
    const others = { isFirstTime: false, readyAt: null, firstOwnerResponseAt: null };
    const stored = ({ author, updatedAt, ...rest }: SyncedItem) => ({
      ...{ ...rest, ...others, id: expect.any(String) as string, appId },
      ...{ authorId: author?.id ?? null, lastActivityAt: updatedAt },
    });
    expect(await itemsOf(database)).toEqual(full().issues.items.map(stored));
    const people = await owner.select().from(githubUsers).orderBy(githubUsers.login);
    expect(people).toEqual([1, 3].map((id) => ({ ...userRow(id), displayName: null })));
    const { title, dueOn, url } = milestone(1);
    const row = { appId, number: 1, title, progress: 75, dueOn, url };
    expect(await owner.select().from(milestones)).toEqual([row]);
    const [issues, repository] = [tag("new"), tag(null, at("01T10:00:01"))];
    const { validators } = await startOf(app, appId);
    expect(validators).toEqual({ issues, repository, releases: issues, milestones: issues });
  });

  test("the last commit, the number of commits and the number of open issues are stored", async () => {
    const { database, app, appId, start } = await oneApp();
    const empty = { lastCommitAt: null, commits: 0, openIssues: 0 };
    for (const branch of [BRANCH, empty]) {
      await storeSync(app, start, quiet({ branch }));
      expect(await appOf(database, appId)).toMatchObject(branch);
    }
  });

  test("a renamed repository gets its new name, also in the links of its release notes", async () => {
    const { database, app, owner, appId, start } = await oneApp();
    const repository = changed(facts({ owner: "New-Owner", name: "renamed" }));
    const list = changed([release(1, { notes: "[file](a.md)" })]);
    await storeSync(app, start, quiet({ repository, releases: list }));
    expect(await appOf(database, appId)).toMatchObject({
      ownerLogin: "New-Owner",
      name: "renamed",
    });
    const [row] = await owner.select().from(releases);
    expect(row?.notesHtml).toContain("https://github.com/New-Owner/renamed/blob/v1/a.md");
  });

  test("a name that another app still has discards the result", async () => {
    const { database, app, start } = await oneApp();
    await insertApp(database, { name: "Taken" });
    const before = await everything(database);
    const result = { ...full(), repository: changed(facts({ name: "taken" })) };
    expect(await storeSync(app, start, result)).toEqual(discarded("name_taken"));
    expect(await everything(database)).toEqual(before);
  });

  test("a repository that became private loses the versions of its packages", async () => {
    const { database, app, owner, appId, start } = await oneApp();
    const other = await insertApp(database, { name: "other" });
    const known = { registry: "npm", lookupStatus: "found", latestVersion: "1.0.0" } as const;
    await owner.insert(packages).values({ ...known, appId, name: "mine" });
    await owner.insert(packages).values({ ...known, appId: other, name: "theirs" });
    const versions = async (isPrivate: boolean) => {
      await storeSync(app, start, quiet({ repository: changed(facts({ isPrivate })) }));
      const rows = await owner.select().from(packages).orderBy(packages.name);
      return rows.map(({ lookupStatus, latestVersion }) => [lookupStatus, latestVersion]);
    };
    const kept = ["found", "1.0.0"];
    expect(await versions(false)).toEqual([kept, kept]);
    expect(await versions(true)).toEqual([["private_not_checked", null], kept]);
    expect((await startOf(app, appId)).isPrivate).toBe(true);
  });

  test("a milestone is complete only if no issue is open", async () => {
    const { app, owner, start } = await oneApp();
    const list = [
      milestone(1, { openIssues: 0, closedIssues: 0 }),
      milestone(2, { openIssues: 1, closedIssues: 199 }),
      milestone(3, { openIssues: 0, closedIssues: 1 }),
      milestone(4, { openIssues: MOST, closedIssues: MOST }),
    ];
    await storeSync(app, start, quiet({ milestones: changed(list) }));
    const rows = await owner.select().from(milestones).orderBy(milestones.number);
    expect(rows.map(({ progress }) => progress)).toEqual([0, 99, 100, 50]);
  });

  test("closed milestones and deleted releases are gone, and those of other apps stay", async () => {
    const { database, app, appId, start } = await oneApp();
    const other = await insertApp(database, { name: "other" });
    const lists = (numbers: number[], ids = numbers) => {
      const milestoneList = changed(numbers.map((number) => milestone(number)));
      return quiet({ releases: changed(ids.map((id) => release(id))), milestones: milestoneList });
    };
    await storeSync(app, start, lists([1, 2]));
    await storeSync(app, await startOf(app, other), lists([1, 2]));
    const expectLeft = async (...mine: number[]) => {
      const all = await everything(database);
      const parts = { releases: "github_release_id", milestones: "number" };
      for (const [name, key] of Object.entries(parts)) {
        const of = (id: string) => all[name]?.filter((row) => row.app_id === id);
        expect(new Set(of(appId)?.map((row) => row[key]))).toEqual(new Set(mine));
        expect(of(other)).toHaveLength(2);
      }
    };
    await storeSync(app, start, lists([2, 3]));
    await expectLeft(2, 3);
    // Not changed, or not read.
    await storeSync(app, start, quiet());
    await expectLeft(2, 3);
    await storeSync(app, start, lists([]));
    await expectLeft();
    // GitHub can give more releases. The 10 newest are kept.
    const newest = upTo(14).slice(4);
    await storeSync(app, start, lists(newest, upTo(14)));
    await expectLeft(...newest);
  });

  test("release notes are stored with renderer_version and warning_code", async () => {
    const { app, owner, start } = await oneApp();
    const notes = "**Bold** [file](docs/a.md) <script>alert(1)</script>";
    /** Deeper than the pipeline takes. */
    const broken = ">".repeat(200_000);
    const list = [release(4, { notes }), release(3), release(2, { areNotesTooLarge: true })];
    list.push(release(1, { notes: broken }));
    await storeSync(app, start, quiet({ releases: changed(list) }));
    const rows = await owner.select().from(releases).orderBy(releases.githubReleaseId);
    const none = { notesSource: null, notesHtml: null, rendererVersion: null, warningCode: null };
    const code = expect.stringMatching(/^(failed|too_slow|too_large)$/) as string;
    const { publishedAt } = release(4);
    expect(rows).toMatchObject([
      { ...none, notesSource: broken, warningCode: code },
      { ...none, warningCode: "too_large" },
      none,
      { tag: "v4", publishedAt, notesSource: notes, rendererVersion: RENDERER_VERSION },
    ]);
    expect(rows[3]?.warningCode).toBeNull();
    expect(rows[3]?.notesHtml).toContain("<strong>Bold</strong>");
    expect(rows[3]?.notesHtml).toContain(`${PAGE}/blob/v4/docs/a.md`);
    expect(rows[3]?.notesHtml).not.toContain("<script");
  });
});

describe("a sync that repeats, or comes late", () => {
  test("the same sync twice changes only times", async () => {
    const { database, app, appId, start } = await oneApp();
    await storeSync(app, start, full());
    const before = await everything(database);
    const second = laterThan(await startOf(app, appId));
    expect(await storeSync(app, second, full())).toEqual(STORED);
    const after = await everything(database);
    expect((await appOf(database, appId)).lastSyncedAt).toEqual(second.startedAt);
    const time = { last_synced_at: before.apps?.[0]?.last_synced_at };
    expect({ ...after, apps: [{ ...after.apps?.[0], ...time }] }).toEqual(before);
  });

  test("an older result is discarded", async () => {
    const { database, app, start } = await oneApp();
    await storeSync(app, laterThan(start), found([item(1, { title: "New" })]));
    const before = await everything(database);
    expect(await storeSync(app, start, full())).toEqual(discarded("newer_sync"));
    expect(await everything(database)).toEqual(before);
  });

  test("of two syncs at once the one that started later wins, whoever stores first", async () => {
    const { database, app, owner, appId, start: older } = await oneApp();
    const newer = laterThan(older);
    const result = (start: SyncStart) =>
      found([item(1, { title: start === newer ? "newer" : "older" })]);
    for (const [first, second, end] of [
      [older, newer, STORED],
      [newer, older, discarded("newer_sync")],
    ] as const) {
      await owner.update(apps).set({ lastSyncedAt: null });
      const { other } = await whileStoring(database, first, result(first), () =>
        storeSync(app, second, result(second)),
      );
      expect(other).toEqual(ended(end));
      expect(await itemsOf(database)).toMatchObject([{ title: "newer" }]);
      expect((await appOf(database, appId)).lastSyncedAt).toEqual(newer.startedAt);
    }
  });

  test("a purged, hidden or deleted app is not written", async () => {
    const { database, app, owner, appId, start } = await oneApp();
    const expectDiscarded = async (reason: string) => {
      const before = await everything(database);
      const alongside = vi.fn(() => Promise.resolve());
      expect(await storeSync(app, start, full(), alongside)).toEqual(discarded(reason));
      expect(await everything(database)).toEqual(before);
      expect(alongside).not.toHaveBeenCalled();
    };
    await owner.update(apps).set({ visibility: "hidden", hiddenAt: sql`now()`, syncGeneration: 1 });
    await expectDiscarded("app_hidden");
    // Hidden and visible again since the start.
    await owner.update(apps).set({ visibility: "visible", hiddenAt: null });
    await expectDiscarded("app_hidden");
    expect(await storeSync(app, await startOf(app, appId), quiet())).toEqual(STORED);
    await owner.delete(apps);
    await expectDiscarded("app_gone");
    // "Delete all data", and then a new sign-in.
    await owner.update(schema.instanceState).set({ dataGeneration: GENERATION + 1 });
    await expectDiscarded("old_generation");
    await owner.update(schema.instanceState).set({ status: "unconfigured" });
    await expectDiscarded("unconfigured");
  });

  test("a purge during the store leaves nothing, whoever has the app first", async () => {
    const lock = { lock: "no key update", generation: GENERATION } as const;
    const first = await oneApp();
    const purged = await writeWithLock(first.app, lock, async (transaction) => {
      await transaction.delete(apps);
      const store = race.track(storeSync(first.app, first.start, full()));
      await behind(first.database, transaction, store);
      return { store };
    });
    if (purged.outcome === "refused") throw new Error("The purge was refused");
    expect(await purged.value.store.settled).toEqual(ended(discarded("app_gone")));
    expect(await everything(first)).toEqual(EMPTY);
    const second = await oneApp();
    const { store, other } = await whileStoring(second.database, second.start, full(), () =>
      writeWithLock(second.app, lock, (transaction) => transaction.delete(apps)),
    );
    expect([store, other.status]).toEqual([STORED, "fulfilled"]);
    // People go in a step of their own (ADR-0007).
    const { githubUsers: people, ...others } = await everything(second);
    expect(people).toHaveLength(2);
    expect({ ...others, githubUsers: [] }).toEqual(EMPTY);
  });

  test("a sync that waits for a deletion writes nothing", async () => {
    const { database, app, start } = await oneApp();
    const end = await race.deletionFirst(database, () => storeSync(app, start, full()));
    expect(end).toEqual({ writer: ended(discarded("unconfigured")), tablesWithRows: [] });
  });

  test("a deletion waits for a store that writes, and removes everything", async () => {
    for (const table of [githubUsers, activityItems, releases, httpValidators]) {
      const { database, app, start } = await oneApp();
      const end = await race.writerFirst(database, table, () => storeSync(app, start, full()));
      expect(end).toEqual({ writer: ended(STORED), tablesWithRows: [] });
    }
  });
});

describe("all or nothing", () => {
  test("a lost connection leaves all old values", async () => {
    const { database, app, owner, start } = await oneApp();
    await storeSync(app, start, found([item(1, { title: "Old" })]));
    const before = await everything(database);
    const cleanUps: CleanUps = [];
    const proxy = await proxyTo(database.appUrl, cleanUps);
    const proxied = openDatabase("worker", { environment: "test", databaseUrl: proxy.url });
    onTestFinished(async () => {
      await proxied.$client.end();
      for (const end of cleanUps.toReversed()) await end();
    });
    const store = storeSync(proxied, start, full(), async (transaction) => {
      expect(await transaction.$count(activityItems)).toBe(3);
      proxy.disconnect();
    });
    await expect(store).rejects.toThrow();
    // PostgreSQL notices the end of the connection a moment later.
    await vi.waitFor(async () => {
      const held = sql`select 1 from pg_locks where relation = 'apps'::regclass and mode = 'RowExclusiveLock'`;
      expect((await owner.execute(held)).rows).toEqual([]);
    });
    expect(await everything(database)).toEqual(before);
    expect(await storeSync(app, start, full())).toEqual(STORED);
  });

  test("an error in the last part undoes everything", async () => {
    const { database, app, start } = await oneApp();
    const before = await everything(database);
    const error = new Error("The documents were refused");
    await expect(storeSync(app, start, full(), () => Promise.reject(error))).rejects.toBe(error);
    expect(await everything(database)).toEqual(before);
    // PostgreSQL refuses this text.
    const result = { ...full(), milestones: changed([milestone(1, { title: "\0" })]) };
    expect(await storeSync(app, start, result).catch(errorCode)).toBe("22021");
    expect(await everything(database)).toEqual(before);
  });

  test("documents, settings and waiting items are written in the same transaction, after the items", async () => {
    const { database, app, appId, start } = await oneApp();
    const readyAt = at("02T08:00:00");
    await storeSync(app, start, full(), async (transaction) => {
      expect(await transaction.$count(activityItems)).toBe(3);
      await transaction.update(activityItems).set({ readyAt });
      // The ports of T-080 and T-092 have the same type.
      await storeDocuments(transaction, { appId, documents: [] });
    });
    expect(await itemsOf(database)).toMatchObject([{ readyAt }, { readyAt }, { readyAt }]);
  });
});

describe("validators", () => {
  const newest = at("05T10:00:00");
  const probe = changed({ number: 5, updatedAt: newest });
  const storedAfter = async (items: SyncedItem[], more: Partial<SyncResult["issues"]> = {}) => {
    const { database, app, appId, start } = await oneApp();
    await setValidators(database, appId, "issues");
    const result = found(items, { probe, changedSince: at("05T09:00:00"), ...more });
    expect(await storeSync(app, start, result)).toEqual(STORED);
    const { validators, lastSyncedAt } = await startOf(app, appId);
    expect(lastSyncedAt).toEqual(start.startedAt);
    return validators.issues?.etag;
  };

  test("the validator of the issues probe is not stored when the read lacks the newest item", async () => {
    expect(await storedAfter([])).toBe("old");
    expect(await storedAfter([item(4, { updatedAt: newest })])).toBe("old");
    // It is there, in an older version.
    expect(await storedAfter([item(5, { updatedAt: at("05T09:59:59") })])).toBe("old");
    expect(await storedAfter([], { changedSince: null })).toBe("old");
  });

  test("it is stored when the read has the newest item, or does not have to", async () => {
    const [same, later] = [newest, at("05T10:00:01")].map((time) => item(5, { updatedAt: time }));
    expect(await storedAfter([present(same)])).toBe("new");
    expect(await storedAfter([present(later)])).toBe("new");
    // Not newer than the limit.
    expect(await storedAfter([], { changedSince: newest })).toBe("new");
    // A repository without any item.
    expect(await storedAfter([], { probe: changed(null) })).toBe("new");
  });

  test("a read that gives no validator overwrites the stored one with empty", async () => {
    const { database, app, appId, start } = await oneApp();
    const resources = ["repository", "issues", "releases", "milestones"];
    await setValidators(database, appId, ...resources);
    const none = tag(null);
    await storeSync(app, start, {
      ...found([], { probe: changed(null, none) }),
      repository: changed(facts(), none),
      releases: changed([], none),
      milestones: changed([], none),
    });
    const empty = Object.fromEntries(resources.map((resource) => [resource, none]));
    expect((await startOf(app, appId)).validators).toEqual(empty);
  });
});

describe("issues and pull requests", () => {
  test("an open item that a full pass did not find is deleted or updated", async () => {
    const { database, app, appId, start } = await oneApp();
    const other = await insertApp(database, { name: "other" });
    const pull = { kind: "pull_request" } as const;
    const all = [item(1), item(2), item(3, pull), item(4, { state: "closed" }), item(5)];
    await storeSync(app, start, found(all));
    await storeSync(app, await startOf(app, other), found(all));
    const open = await readOpenItems(app, appId);
    const names = open.map(({ kind, number }) => `${kind} ${number}`);
    expect(names).toEqual(["issue 1", "issue 2", "issue 5", "pull_request 3"]);
    // GitHub still has 1, closed, and does not have 2 and 3. Nobody asked for 5, so it stays.
    const closed = item(1, { state: "closed", closedAt: at("04T10:00:00") });
    const gone = open.filter(({ number }) => number !== 5);
    await storeSync(app, start, found([closed], { gone }));
    const rows = await itemsOf(database);
    const mine = rows.filter((row) => row.appId === appId);
    const states = mine.map(({ number, state }) => `${number} ${state}`);
    expect(states).toEqual(["1 closed", "4 closed", "5 open"]);
    expect(rows).toHaveLength(3 + all.length);
    expect(await readOpenItems(app, appId)).toEqual([{ kind: "issue", number: 5 }]);
  });

  test("an update keeps the ID, the dismissal and what other tasks found out", async () => {
    const { database, app, owner, start } = await oneApp();
    await storeSync(app, start, found([item(1)]));
    const time = at("01T11:00:00");
    const known = { isFirstTime: true, readyAt: time, firstOwnerResponseAt: time };
    await owner.update(activityItems).set(known);
    const before = present((await itemsOf(database))[0]);
    await owner.insert(schema.inboxDismissals).values({ itemId: before.id, activityMarker: time });
    const change = { title: "New", updatedAt: at("05T10:00:00"), author: null };
    await storeSync(app, start, found([item(1, change)]));
    const after = { title: "New", lastActivityAt: change.updatedAt, authorId: null };
    expect(await itemsOf(database)).toEqual([{ ...before, ...after }]);
    expect(await owner.$count(schema.inboxDismissals)).toBe(1);
  });

  test("a person gets the login and picture of now, and keeps the name", async () => {
    const { app, owner, start } = await oneApp();
    const same = { displayName: "Same", ...USER };
    await owner.insert(githubUsers).values([
      { githubUserId: 1, login: "old", ...same },
      { githubUserId: 2, login: "person--2", ...same },
    ]);
    const avatarUrl = "https://avatars.githubusercontent.com/u/1";
    const now = { login: "new", avatarUrl, isBot: true };
    await storeSync(app, start, found([item(1, { author: person(1, now) }), item(2)]));
    expect(await owner.select().from(githubUsers).orderBy(githubUsers.githubUserId)).toEqual([
      { githubUserId: 1, ...same, ...now },
      { githubUserId: 2, login: "person--2", ...same },
    ]);
  });

  test("repeated releases, milestones, items and people are stored once", async () => {
    const { database, app, owner, start } = await oneApp();
    const author = person(9);
    const old = item(1, { title: "Old", updatedAt: at("01T10:00:00"), author });
    // The newest version stays, and so does an item that was found and reported as gone.
    const items = [old, item(1, { author }), old, item(2, { author })];
    const result: SyncResult = {
      ...found(items, { gone: [{ kind: "issue", number: 1 }] }),
      releases: changed([release(1), release(1)]),
      milestones: changed([milestone(1), milestone(1)]),
    };
    const ids: string[][] = [];
    while (ids.length < 2) {
      expect(await storeSync(app, start, result)).toEqual(STORED);
      const rows = await itemsOf(database);
      expect(rows).toMatchObject([{ title: "Item 1" }, { title: "Item 2" }]);
      ids.push(rows.map(({ id }) => id));
    }
    expect(ids[1]).toEqual(ids[0]);
    for (const table of [releases, milestones, githubUsers]) {
      expect(await owner.$count(table)).toBe(1);
    }
  });

  test("the number of queries does not grow with the number of items", async () => {
    const { app, start } = await oneApp();
    const query = vi.spyOn(Client.prototype, "query");
    onTestFinished(() => query.mockRestore());
    const queries = async (count: number) => {
      const numbers = upTo(count);
      const gone = numbers.map((number) => ({ kind: "issue", number: -number }) as const);
      const list = changed(numbers.map((number) => milestone(number)));
      const items = found(
        numbers.map((number) => item(number)),
        { gone },
      );
      query.mockClear();
      await storeSync(app, start, { ...full(), ...items, milestones: list });
      return query.mock.calls.length;
    };
    // Without data to store: begin, both locks, the app, people, items and commit.
    const few = await queries(1);
    expect(few).toBeGreaterThan(8);
    expect(few).toBeLessThanOrEqual(16);
    expect(await queries(2_000)).toBe(few);
  });

  test("texts at their limits are stored as they are", async () => {
    const { database, app, owner, appId, start } = await oneApp();
    const title = '漢"\\,{}\n'.repeat(147).slice(0, 1_024);
    const url = "https://github.com/".padEnd(2_048, "a");
    const text = "漢".repeat(10_000);
    const notes = "漢".repeat(Math.floor(MAX_SOURCE_BYTES / 3));
    const author = person(Number.MAX_SAFE_INTEGER, { login: "b".repeat(100), isBot: true });
    const texts = { description: text, licence: text, topics: upTo(100).map(() => text) };
    const result: SyncResult = {
      // Half of a character can come from GitHub too.
      ...found([item(MOST, { title, url, author }), item(1, { title: "a\uD83D", author })]),
      repository: changed(facts(texts)),
      branch: { lastCommitAt: null, commits: MOST, openIssues: MOST },
      releases: changed([{ ...release(1), id: author.id, tag: title, notes, url }]),
      milestones: changed([milestone(MOST, { title, url })]),
    };
    expect(await storeSync(app, start, result)).toEqual(STORED);
    expect(await appOf(database, appId)).toMatchObject({ ...texts, commits: MOST });
    expect(await itemsOf(database)).toMatchObject([
      { number: 1, title: "a\uFFFD" },
      { number: MOST, title, url, authorId: author.id },
    ]);
    const expected = { tag: title, notesSource: notes, url };
    expect(await owner.select().from(releases)).toMatchObject([expected]);
    expect(await owner.select().from(milestones)).toMatchObject([{ title, url }]);
  }, 60_000);
});

describe("with the reads of GitHub", () => {
  /** The fake writes links to its own address here, so DevBoard refuses every one of them. */
  async function readAndStore() {
    const fake = await startFakeGithub();
    onTestFinished(() => fake.close());
    const { api, web } = fake.urls;
    const settle = () => Promise.resolve();
    const fetch = createOutboundFetch({
      environment: "test",
      githubApiUrl: api,
      githubWebUrl: web,
    });
    const get = () => Promise.resolve(fake.installationToken());
    const tokens = { get, drop: () => Promise.resolve([]) };
    const clock = { now: () => Date.now(), wait: settle };
    const log = createLogger(() => {});
    const database = {} as Database;
    const createBudget = () => ({
      reserve: () => Promise.resolve({ isGranted: true as const, settle }),
    });
    const createBreaker = () => ({
      admit: () => true,
      test: () => Promise.resolve("closed" as const),
    });
    const more = { config: { githubApiUrl: api }, random: () => 0.5, onResume: () => {} };
    const parts = { createPauseRecorder, createProbe, createBudget, createBreaker };
    const gateway = createGateway({ fetch, tokens, clock, log, database, ...more }, parts);
    const { repositories, accounts } = fake.control.state();
    const { id: repositoryId, name } = present(repositories[0]);
    const { id, login } = present(accounts.find((account) => account.login === "demo-owner"));
    fake.control.putContent({
      repository: repositoryId,
      milestones: [{ title: "First" }, { title: "Second" }],
      releases: [{ tag: "v1" }],
      items: [{ title: "1" }, { title: "2" }, { title: "3" }, { title: "4", kind: "pull" }],
    });
    const repository = { owner: login, name };
    const target = { repository, repositoryId, purpose: "scheduled" } as const;
    const opened = await oneApp({ githubRepoId: repositoryId, ownerLogin: login, name });
    const probe = await reads.readNewestItem(gateway, target);
    const rest = await reads.readItems(gateway, { ...target, state: "all" });
    const owner = { id, login };
    const graphql = await readActivity(gateway, { ...target, owner, changedSince: null });
    const outcome = await storeSync(opened.app, opened.start, {
      ...found([...rest.issues, ...rest.pullRequests, ...graphql], { probe }),
      repository: await reads.readRepository(gateway, target),
      releases: await reads.readReleases(gateway, target),
      milestones: await reads.readMilestones(gateway, target),
    });
    const items = await itemsOf(opened);
    return {
      ...opened,
      page: `https://github.com/${login}/${name}`,
      outcome,
      rest,
      graphql,
      items,
    };
  }

  test("a release, a milestone and an item whose link was refused do not stop the store", async () => {
    const { outcome, database } = await readAndStore();
    expect(outcome).toEqual(STORED);
    expect((await everything(database)).httpValidators).toHaveLength(4);
  });

  test("a link that is not on github.com is stored as the address on github.com, for a release, a milestone, an issue and a pull request", async () => {
    const { database, page, items } = await readAndStore();
    const all = await everything(database);
    expect(all.releases).toMatchObject([{ url: `${page}/releases/tag/v1` }]);
    expect(all.milestones?.map(({ url }) => url)).toContain(`${page}/milestone/2`);
    const paths = ["issues/1", "issues/2", "issues/3", "pull/4"];
    expect(items.map(({ url }) => url)).toEqual(paths.map((path) => `${page}/${path}`));
  });

  test("an item that REST and GraphQL both gave is stored once", async () => {
    const { rest, graphql, items } = await readAndStore();
    expect([rest.issues.length + rest.pullRequests.length, graphql.length]).toEqual([4, 4]);
    expect(items).toHaveLength(4);
  });
});

/** The clean-up of ADR-0007: a step of its own, which skips the rows that somebody has locked. */
async function cleanUp({ owner }: TestDatabase) {
  const deleted = await owner.execute(sql`
    delete from github_users where github_user_id in (
      select github_user_id from github_users u
      where not exists (select 1 from activity_items where author_id = u.github_user_id)
      for update skip locked
    ) returning login`);
  return deleted.rows;
}
describe("together with other writers", () => {
  test("a clean-up leaves a person whom a store is about to need", async () => {
    const { database, app, owner, start } = await oneApp();
    await owner.insert(githubUsers).values(upTo(2).map(userRow));
    // The store stops after the people and before the items.
    const { store } = await owner.transaction(async (barrier) => {
      await barrier.execute(sql`lock table ${activityItems} in share mode`);
      const work = race.track(storeSync(app, start, found([item(1)])));
      await behind(database, barrier, work);
      expect(await cleanUp(database)).toEqual([{ login: "person--2" }]);
      return { store: work };
    });
    expect(await store.settled).toEqual(ended(STORED));
    expect(await itemsOf(database)).toMatchObject([{ authorId: 1 }]);
  });

  test("syncs that share people, a clean-up, a heartbeat, a webhook and a deletion do not deadlock", async () => {
    const { database, app, owner, start } = await oneApp();
    const starts = [start];
    while (starts.length < 4) starts.push(await startOf(app, await insertApp(database)));
    /** Each sync has them in another order, and with another login, so that every row is written. */
    const store = (sync: SyncStart, index: number, round: number) => {
      const turned = upTo(200).map((id) => ((id + index * 50) % 200) + 1);
      const author = (id: number) => person(id, { login: `login-${index}-${round}` });
      return storeSync(app, sync, found(turned.map((id) => item(id, { author: author(id) }))));
    };
    const lock = { lock: "key share", generation: GENERATION } as const;
    const write = (statement: SQL) =>
      writeWithLock(app, lock, (transaction) => transaction.execute(statement));
    const beat = sql`insert into worker_state (started_at, seen_at) values (now(), now())
      on conflict (only_row) do update set seen_at = now()`;
    const delivery = sql`insert into webhook_deliveries (delivery_id, event, outcome)
      values (gen_random_uuid(), 'issues', 'queued')`;
    await owner.insert(githubUsers).values(upTo(200).map(userRow));
    for (const round of upTo(10)) {
      const others = [write(beat), write(delivery), cleanUp(database)];
      const stores = starts.map((sync, index) => store(sync, index, round));
      expect(await Promise.all(stores)).toEqual(starts.map(() => STORED));
      await Promise.all(others);
    }
    const end = await race.writerFirst(database, activityItems, () => store(start, 0, 0));
    expect(end).toMatchObject({ writer: { value: STORED }, tablesWithRows: [] });
  });

  test("two syncs that know the same people do not wait for each other", async () => {
    const { database, app, start } = await oneApp();
    const other = await startOf(app, await insertApp(database, { name: "other" }));
    const result = found([item(1), item(2)]);
    await storeSync(app, start, result);
    const inner = async () => expect(await storeSync(app, other, result)).toEqual(STORED);
    expect(await storeSync(app, start, result, inner)).toEqual(STORED);
  });

  test("50,000 items with long titles are stored inside the limits of a transaction", async () => {
    const { app, owner, start } = await oneApp();
    const items = upTo(50_000).map((number) => item(number, { title: "t".repeat(1_024) }));
    // New, and then there. PostgreSQL ends a statement after 5 seconds and a transaction after 10.
    expect(await storeSync(app, start, found(items))).toEqual(STORED);
    expect(await storeSync(app, start, found(items))).toEqual(STORED);
    expect(await owner.$count(activityItems)).toBe(items.length);
  }, 120_000);
});
