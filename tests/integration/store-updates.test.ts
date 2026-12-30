import { eq, sql } from "drizzle-orm";
import { describe, expect, test } from "vitest";
import type { SyncedItem, SyncResult, SyncStart } from "@/features/sync/infrastructure/store";
import { readSyncStart, storeSync } from "@/features/sync/infrastructure/store";
import type { Database } from "@/platform/db";
import { errorCode } from "@/platform/db/migration-error";
import * as schema from "@/platform/db/schema";
import { setupPostgres, type TestDatabase } from "./support/postgres";
import { insertApp, present } from "./support/schema";

/* More of `storeSync()`: a clock that was set back, every column of an update, and very many items. */

const { activityItems, apps, httpValidators } = schema;
type ItemRow = typeof activityItems.$inferSelect;
const PAGE = "https://github.com/some-owner/app";
const UNCHANGED = { isChanged: false } as const;
const STORED = { outcome: "stored" };
const DISCARDED = { outcome: "discarded", reason: "newer_sync" };
const at = (time: string) => new Date(`2026-12-${time}Z`);
const postgres = setupPostgres();

/** A database with one app, and the start of a sync of it. */
async function oneApp(values: Parameters<typeof insertApp>[1] = {}) {
  const database = await postgres.createDatabase();
  await database.owner.update(schema.instanceState).set({ status: "active" });
  const appId = await insertApp(database, { name: "app", ...values });
  return { database, ...database, appId, start: await startOf(database.app, appId) };
}
const startOf = async (db: Database, appId: string) => present(await readSyncStart(db, appId));
const laterThan = (start: SyncStart, ms = 1) => ({
  ...start,
  startedAt: new Date(+start.startedAt + ms),
});

const item = (number: number, more: Partial<SyncedItem> = {}): SyncedItem => ({
  ...{ kind: "issue", number, title: `Item ${number}`, author: null, state: "open" },
  ...{ isDraft: false, openedAt: at("01T10:00:00"), closedAt: null, mergedAt: null },
  ...{ updatedAt: at("02T10:00:00"), url: `${PAGE}/issues/${number}`, ...more },
});
const found = (items: readonly SyncedItem[], gone: SyncResult["issues"]["gone"] = []) => ({
  repository: UNCHANGED,
  issues: { probe: UNCHANGED, changedSince: null, items, gone },
  releases: UNCHANGED,
});
const titled = (title: string) => found([item(1, { title })]);
const itemsOf = ({ owner }: Pick<TestDatabase, "owner">) =>
  owner.select().from(activityItems).orderBy(activityItems.kind, activityItems.number);
const lastSyncOf = async ({ owner }: Pick<TestDatabase, "owner">, appId: string) =>
  present((await owner.select().from(apps).where(eq(apps.id, appId)))[0]).lastSyncedAt;

describe("a clock of the database that was set back", () => {
  /** The last sync has a time that the clock has not reached again. */
  const FUTURE = { lastSyncedAt: new Date("2100-01-01T00:00:00.000Z") };

  test("the next sync is stored, and its time is the real one again", async () => {
    const { database, app, appId, start } = await oneApp(FUTURE);
    expect(start.lastSyncedAt).toEqual(FUTURE.lastSyncedAt);
    expect(await storeSync(app, start, titled("now"))).toEqual(STORED);
    expect(await itemsOf(database)).toMatchObject([{ title: "now" }]);
    expect(await lastSyncOf(database, appId)).toEqual(start.startedAt);
  });

  test("of two syncs after that, the older result is still discarded", async () => {
    const { database, app, owner, appId, start: older } = await oneApp(FUTURE);
    const newer = laterThan(older);
    expect(await storeSync(app, newer, titled("newer"))).toEqual(STORED);
    expect(await storeSync(app, older, titled("older"))).toEqual(DISCARDED);
    expect(await itemsOf(database)).toMatchObject([{ title: "newer" }]);

    await owner.update(apps).set(FUTURE);
    expect(await storeSync(app, older, titled("older"))).toEqual(STORED);
    expect(await storeSync(app, newer, titled("newer"))).toEqual(STORED);
    expect(await itemsOf(database)).toMatchObject([{ title: "newer" }]);
    expect(await lastSyncOf(database, appId)).toEqual(newer.startedAt);
  });
});

test.each([
  ["that was never synced", null],
  ["that was synced before", at("01T00:00:00")],
])(
  "two syncs of an app %s with the same start: neither is older, so both are stored",
  async (_case, lastSyncedAt) => {
    const { database, app, start } = await oneApp({ lastSyncedAt });
    expect(await storeSync(app, start, titled("first"))).toEqual(STORED);
    expect(await storeSync(app, { ...start }, titled("second"))).toEqual(STORED);
    expect(await itemsOf(database)).toMatchObject([{ title: "second" }]);
    // One that started before both of them is older.
    expect(await storeSync(app, laterThan(start, -1), titled("older"))).toEqual(DISCARDED);
  },
);

describe("what an update changes", () => {
  const { updatedAt, ...before } = item(1, {
    ...{ kind: "pull_request", isDraft: true, url: `${PAGE}/pull/1` },
    author: { id: 1, login: "one", avatarUrl: null, isBot: false },
  });
  const rowOf = ({ author, ...rest }: typeof before, lastActivityAt: Date) => ({
    ...{ ...rest, lastActivityAt, authorId: author?.id ?? null },
  });
  const CHANGES: Partial<SyncedItem>[] = [
    { title: "New" },
    { author: null },
    { state: "merged" },
    { isDraft: false },
    { openedAt: at("01T09:00:00") },
    { closedAt: at("03T10:00:00") },
    { mergedAt: at("03T11:00:00") },
    { url: "https://github.com/new-owner/app/pull/1" },
  ];

  test.each(CHANGES.map((change) => [Object.keys(change).join(), change] as const))(
    "%s, and nothing else",
    async (_name, change) => {
      const { database, app, start } = await oneApp();
      await storeSync(app, start, found([{ ...before, updatedAt }]));
      const [old] = await itemsOf(database);
      expect(old).toMatchObject(rowOf(before, updatedAt));

      await storeSync(app, start, found([{ ...before, updatedAt, ...change }]));

      const expected: ItemRow = {
        ...present(old),
        ...rowOf({ ...before, ...change }, updatedAt),
      };
      expect(expected).not.toEqual(old);
      expect(await itemsOf(database)).toEqual([expected]);
    },
  );

  test("the end of a pull request goes away when it is opened again", async () => {
    const { database, app, start } = await oneApp();
    const closed = { state: "closed", closedAt: at("03T10:00:00") } as const;
    await storeSync(app, start, found([item(1, closed)]));
    await storeSync(app, start, found([item(1)]));
    expect(await itemsOf(database)).toMatchObject([{ state: "open", closedAt: null }]);
  });
});

test("an item that is gone takes no item of the other kind with it", async () => {
  const { database, app, start } = await oneApp();
  const both = (number: number) => [item(number), item(number, { kind: "pull_request" })];
  await storeSync(app, start, found([...both(1), ...both(2)]));
  const gone = [
    { kind: "issue", number: 1 },
    { kind: "pull_request", number: 2 },
  ] as const;
  await storeSync(app, start, found([], gone));
  expect(await itemsOf(database)).toMatchObject([
    { kind: "issue", number: 2 },
    { kind: "pull_request", number: 1 },
  ]);
});

test("a sync starts with the validators of its own app only", async () => {
  const { database, app, owner, appId, start } = await oneApp();
  const other = await insertApp(database, { name: "other" });
  const row = (id: string, resource: string, etag: string) => ({ appId: id, resource, etag });
  await owner
    .insert(httpValidators)
    .values([
      row(appId, "issues", "mine"),
      row(other, "issues", "theirs"),
      row(other, "releases", "theirs"),
    ]);
  expect(start.validators).toEqual({});
  const mine = { issues: { etag: "mine", lastModified: null } };
  expect((await startOf(app, appId)).validators).toEqual(mine);
  const theirs = { etag: "theirs", lastModified: null };
  expect((await startOf(app, other)).validators).toEqual({ issues: theirs, releases: theirs });
});

describe("very many items", () => {
  const COUNT = 50_000;
  /** PostgreSQL ends a statement after 5 seconds and a transaction after 10. */
  const TIME_LIMITS = ["57014", "25P04"];
  /** `plainInsert()` takes about 350 ms where the store takes 2 seconds. */
  const SLOW_MS = 1_000;

  /** How long the machine takes to write as many rows of the same size, without any code of DevBoard. */
  async function plainInsert({ owner }: TestDatabase, appId: string): Promise<number> {
    const start = performance.now();
    await owner.transaction(async (transaction) => {
      await transaction.execute(sql`
        create temp table plain (like ${activityItems} including all) on commit drop`);
      await transaction.execute(sql`
        insert into plain (app_id, kind, number, title, state, is_draft, opened_at, last_activity_at, url)
        select ${appId}::uuid, 'issue', number, repeat('t', 1024), 'open', false, now(), now(),
          ${PAGE} || '/issues/' || number
        from generate_series(1, ${COUNT}::integer) as number`);
    });
    return performance.now() - start;
  }

  test("50,000 items with long titles are stored inside the limits of a transaction", async (context) => {
    const { database, app, owner, appId, start } = await oneApp();
    const items = Array.from({ length: COUNT }, (_, index) =>
      item(index + 1, { title: "t".repeat(1_024) }),
    );
    // New, and then there.
    for (let round = 0; round < 2; round += 1) {
      const end = await storeSync(app, start, found(items)).catch((error: unknown) => error);
      if (TIME_LIMITS.includes(errorCode(end) ?? "")) {
        const ms = await plainInsert(database, appId);
        // Then it says nothing about the store. On any other machine the limit counts.
        context.skip(ms > SLOW_MS, `This machine is too slow: a plain insert took ${ms} ms.`);
      }
      expect(end).toEqual(STORED);
    }
    expect(await owner.$count(activityItems)).toBe(COUNT);
  }, 120_000);
});
