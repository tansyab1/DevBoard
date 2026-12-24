import { eq, sql } from "drizzle-orm";
import { describe, expect, expectTypeOf, test } from "vitest";
import { applyMigrations, rollbackLastMigration } from "@/platform/db/migrator";
import * as schema from "@/platform/db/schema";
import type { components } from "@/platform/http/api-types.gen";
import { setupPostgres, type TestDatabase } from "./support/postgres";
import {
  answer,
  CHECK,
  copyMigrations,
  DENIED,
  FOREIGN_KEY,
  insertApp,
  plannerSamples,
  present,
  rows,
  runtimeRights,
  textColumns,
  UNIQUE,
} from "./support/schema";

type Contract = components["schemas"];

const MARKER = "marker-value";
/** Far above every other number of these tests, so that it is easy to find in the samples. */
const MARKER_ID = 7_654_321_000;
const DAY = "2026-12-24";
const NOW = new Date("2026-12-24T12:00:00Z");

const postgres = setupPostgres();
/** This migration with those before it, so that later ones do not change what these tests see. */
const upToContent = copyMigrations("0001_roles", "0002_core", "0003_content");
const upToCore = copyMigrations("0001_roles", "0002_core");

/** What an app has. `github_users` is not in the list, because apps share people. */
const CHILDREN = {
  repo_documents: schema.repoDocuments,
  milestones: schema.milestones,
  releases: schema.releases,
  packages: schema.packages,
  app_contributors: schema.appContributors,
  activity_items: schema.activityItems,
  metric_snapshots: schema.metricSnapshots,
  star_history_days: schema.starHistoryDays,
  star_backfills: schema.starBackfills,
} as const;

const newItem = (
  appId: string,
  number: number,
  values: Partial<typeof schema.activityItems.$inferInsert> = {},
) => ({
  appId,
  kind: "issue" as const,
  number,
  title: "A title",
  state: "open" as const,
  openedAt: NOW,
  lastActivityAt: NOW,
  url: "https://github.com/some-owner/repo/issues/1",
  ...values,
});

const insertUser = ({ app }: TestDatabase, githubUserId: number, login = "some-person") =>
  app.insert(schema.githubUsers).values({ githubUserId, login, isBot: false });

/** One row in each child table, and one dismissal and usage event. `text` stands in every column of text. */
async function fillApp(
  { app }: TestDatabase,
  appId: string,
  { text = "text", userId, number = 1 }: { text?: string; userId: number; number?: number },
): Promise<void> {
  const url = `https://github.com/${text}/${text}`;
  await app.insert(schema.repoDocuments).values({
    appId,
    path: `${text}.md`,
    blobSha: text,
    byteSize: 10,
    source: text,
    html: text,
    parsed: { [text]: text },
    rendererVersion: 1,
  });
  await app
    .insert(schema.milestones)
    .values({ appId, number, title: text, progress: 75, dueOn: NOW, url });
  await app.insert(schema.releases).values({
    appId,
    githubReleaseId: userId,
    tag: text,
    publishedAt: NOW,
    isPrerelease: false,
    notesSource: text,
    notesHtml: text,
    url,
  });
  await app
    .insert(schema.packages)
    .values({ appId, registry: "npm", name: text, latestVersion: text, lookupStatus: "found" });
  await app
    .insert(schema.appContributors)
    .values({ appId, githubUserId: userId, commits: 3, rank: 1 });
  const [item] = await app
    .insert(schema.activityItems)
    .values(newItem(appId, number, { title: text, authorId: userId, url }))
    .returning({ id: schema.activityItems.id });
  await app
    .insert(schema.inboxDismissals)
    .values({ itemId: present(item).id, activityMarker: NOW });
  await app.insert(schema.metricSnapshots).values({ appId, day: DAY, stars: 1 });
  await app.insert(schema.starHistoryDays).values({ appId, day: DAY, newStars: 1 });
  await app.insert(schema.starBackfills).values({ appId, totalAtStart: 1 });
  await app
    .insert(schema.usageEvents)
    .values({ event: "sync_completed", appId, fields: { trigger: "scheduled", duration_ms: 5 } });
}

describe("the migration", () => {
  test("up, down, up gives the same schema, and down leaves nothing", async () => {
    const database = await postgres.createDatabase({ migrated: false });
    const options = { connectionString: database.ownerUrl };
    await applyMigrations(options, upToCore);
    const before = await postgres.dumpSchema(database);

    expect(await applyMigrations(options, upToContent)).toEqual(["0003_content"]);
    const first = await postgres.dumpSchema(database);
    expect(await rollbackLastMigration(options, upToContent)).toBe("0003_content");
    expect(await postgres.dumpSchema(database)).toBe(before);
    await applyMigrations(options, upToContent);

    expect(await postgres.dumpSchema(database)).toBe(first);
    expect(first).toContain("CREATE TABLE public.activity_items");
  });

  test("gives the runtime role exactly these rights, and changes no other", async () => {
    const database = await postgres.createDatabase({ migrated: false });
    const options = { connectionString: database.ownerUrl };
    await applyMigrations(options, upToCore);
    const before = await runtimeRights(database);
    await applyMigrations(options, upToContent);

    const ALL = "DELETE, INSERT, SELECT, UPDATE";
    expect(await runtimeRights(database)).toEqual({
      ...before,
      activity_items: ALL,
      app_contributors: ALL,
      github_users: ALL,
      inbox_dismissals: ALL,
      metric_snapshots: ALL,
      milestones: ALL,
      packages: ALL,
      releases: ALL,
      repo_documents: ALL,
      star_backfills: ALL,
      star_history_days: ALL,
      usage_daily_stats: ALL,
      usage_events: "DELETE, INSERT, SELECT",
    });
  });

  test("has the indexes of architecture section 6 and no other", async () => {
    const database = await postgres.createDatabase({ migrated: false });
    await applyMigrations({ connectionString: database.ownerUrl }, upToContent);
    const tables = [
      ...Object.keys(CHILDREN),
      "github_users",
      "inbox_dismissals",
      "usage_events",
      "usage_daily_stats",
    ];
    const found = await rows<{ definition: string }>(
      database.owner,
      sql`
        SELECT regexp_replace(indexdef, '^CREATE (UNIQUE )?INDEX \\S+ ON public\\.(\\S+) USING btree', '\\1\\2') AS definition
        FROM pg_indexes WHERE schemaname = 'public' AND tablename = ANY(${sql.param(tables)})
        ORDER BY 1`,
    );
    expect(found.map(({ definition }) => definition).toSorted()).toEqual(
      [
        "UNIQUE activity_items (id)",
        "UNIQUE activity_items (app_id, kind, number)",
        "activity_items (author_id)",
        "activity_items (COALESCE(ready_at, opened_at), id) WHERE ((state = 'open'::text) AND (NOT is_draft) AND (first_owner_response_at IS NULL))",
        "activity_items (app_id, kind, last_activity_at DESC)",
        "UNIQUE app_contributors (app_id, github_user_id)",
        "app_contributors (github_user_id)",
        "UNIQUE github_users (github_user_id)",
        "UNIQUE inbox_dismissals (item_id)",
        "UNIQUE metric_snapshots (app_id, day)",
        "UNIQUE milestones (app_id, number)",
        "UNIQUE packages (app_id, registry, name)",
        "UNIQUE releases (app_id, github_release_id)",
        "releases (app_id, published_at DESC)",
        "UNIQUE repo_documents (app_id, path)",
        "UNIQUE star_backfills (app_id)",
        "UNIQUE star_history_days (app_id, day)",
        "UNIQUE usage_daily_stats (day, metric)",
        "usage_events (app_id)",
        "usage_events (event, occurred_at)",
      ].toSorted(),
    );
  });
});

describe("deleting an app", () => {
  test("deleting an app removes every child row", async () => {
    const database = await postgres.createDatabase();
    const { app, owner } = database;
    const [gone, kept] = [await insertApp(database), await insertApp(database)];
    await insertUser(database, 1);
    for (const appId of [gone, kept]) await fillApp(database, appId, { userId: 1 });

    await app.delete(schema.apps).where(eq(schema.apps.id, gone));

    for (const [name, table] of Object.entries(CHILDREN)) {
      expect(await app.select({ appId: table.appId }).from(table), name).toEqual([{ appId: kept }]);
    }
    expect(await app.select().from(schema.inboxDismissals)).toHaveLength(1);
    expect(await app.select().from(schema.githubUsers)).toHaveLength(1);

    // The list above is complete: every table that refers to an app is in it, or known from 0002_core.
    const references = await rows<{ table: string; action: string }>(
      owner,
      sql`
        SELECT conrelid::regclass::text AS table, confdeltype::text AS action FROM pg_constraint
        WHERE contype = 'f' AND confrelid = 'apps'::regclass ORDER BY 1`,
    );
    const CASCADE = "c";
    const SET_NULL = "n";
    expect(Object.fromEntries(references.map(({ table, action }) => [table, action]))).toEqual({
      ...Object.fromEntries(Object.keys(CHILDREN).map((name) => [name, CASCADE])),
      http_validators: CASCADE,
      sync_run_items: CASCADE,
      usage_events: SET_NULL,
    });
  });

  test("usage_events.app_id becomes null", async () => {
    const database = await postgres.createDatabase();
    const { app } = database;
    const [gone, kept] = [await insertApp(database), await insertApp(database)];
    for (const appId of [gone, kept]) {
      await app.insert(schema.usageEvents).values({ event: "sync_failed", appId });
    }

    // The runtime role has no right to change an event. The foreign key does it with the owner's.
    await app.delete(schema.apps).where(eq(schema.apps.id, gone));

    const events = await app.select({ appId: schema.usageEvents.appId }).from(schema.usageEvents);
    expect(events).toHaveLength(2);
    expect(events).toEqual(expect.arrayContaining([{ appId: null }, { appId: kept }]));
  });

  test.each(["app_id", "appId"])("no event can hold the app in the field %s", async (name) => {
    const { app } = await postgres.createDatabase();
    const insert = (fields: Record<string, string>) =>
      answer(app.insert(schema.usageEvents).values({ event: "inbox_item_opened", fields }));
    expect(await insert({ kind: "issue", [name]: "some-id" })).toBe(CHECK);
    expect(await insert({ kind: "issue" })).toBe("accepted");
  });

  test("leaves nothing personal in a table or in the samples of the planner", async () => {
    const database = await postgres.createDatabase();
    const { app, owner } = database;
    // Values that repeat, because PostgreSQL keeps the most frequent ones of each column.
    for (let index = 0; index < 40; index++) {
      const userId = MARKER_ID + (index % 5);
      await app
        .insert(schema.githubUsers)
        .values({
          githubUserId: userId,
          login: MARKER,
          displayName: MARKER,
          avatarUrl: `https://avatars.githubusercontent.com/${MARKER}`,
          isBot: false,
        })
        .onConflictDoNothing();
      await fillApp(database, await insertApp(database), { text: MARKER, userId, number: index });
    }
    await owner.execute(sql`ANALYZE`);
    await app.delete(schema.apps);
    // The clean-up of ADR-0007, which T-066 writes.
    await app.delete(schema.githubUsers);

    const samples = await plannerSamples(database);
    expect(samples).toContain("last_activity_at");
    expect(samples).not.toContain(MARKER);
    // Written in full or without its last digits.
    expect(samples).not.toContain(String(MARKER_ID).slice(0, 7));
    for (const table of [...Object.values(CHILDREN), schema.githubUsers, schema.inboxDismissals]) {
      expect(await app.select().from(table)).toEqual([]);
    }
  });
});

describe("what every table keeps to", () => {
  test("the catalogue holds no text column without statistics 0", async () => {
    const found = await textColumns(await postgres.createDatabase());
    expect(found.map(({ name }) => name)).toEqual(
      expect.arrayContaining([
        "activity_items.title",
        "github_users.login",
        "packages.name",
        "releases.notes_html",
        "repo_documents.parsed",
        "usage_events.fields",
      ]),
    );
    expect(found.filter(({ sampled }) => sampled)).toEqual([]);
  });

  test("a number that names a person or a release on GitHub has statistics 0 too", async () => {
    const { owner } = await postgres.createDatabase();
    const found = await rows(
      owner,
      sql`
        SELECT attrelid::regclass || '.' || attname AS name, attstattarget AS target
        FROM pg_attribute
        WHERE attrelid IN ('github_users'::regclass, 'app_contributors'::regclass,
            'activity_items'::regclass, 'releases'::regclass)
          AND attnum > 0 AND atttypid = 'bigint'::regtype ORDER BY 1`,
    );
    expect(found).toEqual(
      [
        "activity_items.author_id",
        "app_contributors.github_user_id",
        "github_users.github_user_id",
        "releases.github_release_id",
      ].map((name) => ({ name, target: 0 })),
    );
  });

  test("the values that the API shows are those of its contract", () => {
    expectTypeOf<typeof schema.activityItems.$inferSelect.kind>().toEqualTypeOf<
      Contract["InboxItem"]["kind"]
    >();
    expectTypeOf<Contract["UsageEvent"]["event"]>().toExtend<
      typeof schema.usageEvents.$inferSelect.event
    >();
  });
});

describe("content of a repository", () => {
  test("a warning is a code and never a text", async () => {
    const database = await postgres.createDatabase();
    const appId = await insertApp(database);
    const insert = (path: string, warningCode: string) =>
      answer(
        database.app
          .insert(schema.repoDocuments)
          .values({ appId, path, blobSha: "abc", byteSize: 2_000_000, warningCode }),
      );
    expect(await insert("ROADMAP.md", "too_large")).toBe("accepted");
    expect(await insert("ROADMAP.md", "too_large")).toBe(UNIQUE);
    expect(await insert("package.json", `Cannot read ${MARKER}`)).toBe(CHECK);
  });

  test("the progress of a milestone is a percentage", async () => {
    const database = await postgres.createDatabase();
    const appId = await insertApp(database);
    const insert = (number: number, progress: number) =>
      answer(
        database.app
          .insert(schema.milestones)
          .values({ appId, number, title: "v1", progress, url: "https://github.com" }),
      );
    expect(await insert(1, 0)).toBe("accepted");
    expect(await insert(2, 100)).toBe("accepted");
    expect(await insert(3, 101)).toBe(CHECK);
    expect(await insert(4, -1)).toBe(CHECK);
  });

  test("a package of a private repository keeps no version", async () => {
    const database = await postgres.createDatabase();
    const { app } = database;
    const appId = await insertApp(database);
    await app
      .insert(schema.packages)
      .values({ appId, registry: "npm", name: "x", latestVersion: "1.0.0", lookupStatus: "found" });
    const setPrivate = (values: { latestVersion?: null }) =>
      answer(app.update(schema.packages).set({ lookupStatus: "private_not_checked", ...values }));

    expect(await setPrivate({})).toBe(CHECK);
    expect(await setPrivate({ latestVersion: null })).toBe("accepted");
    expect(
      await answer(app.update(schema.packages).set({ lookupStatus: "E404 not found" as never })),
    ).toBe(CHECK);
    expect(await answer(app.update(schema.packages).set({ registry: "crates" as never }))).toBe(
      CHECK,
    );
  });
});

describe("people and their items", () => {
  test("an item is stored once for each app, kind and number", async () => {
    const database = await postgres.createDatabase();
    const { app } = database;
    const [first, second] = [await insertApp(database), await insertApp(database)];
    const insert = (item: ReturnType<typeof newItem>) =>
      answer(app.insert(schema.activityItems).values(item));

    expect(await insert(newItem(first, 1))).toBe("accepted");
    expect(await insert(newItem(first, 1))).toBe(UNIQUE);
    expect(await insert({ ...newItem(first, 1), kind: "pull_request" })).toBe("accepted");
    expect(await insert(newItem(second, 1))).toBe("accepted");
    expect(await insert(newItem(first, 2, { state: "draft" as never }))).toBe(CHECK);
    expect(await insert(newItem(first, 2, { kind: "discussion" as never }))).toBe(CHECK);
  });

  test("a person who is still needed cannot be deleted, and an author may be unknown", async () => {
    const database = await postgres.createDatabase();
    const { app } = database;
    const appId = await insertApp(database);
    await insertUser(database, 1);
    await insertUser(database, 2);
    await app.insert(schema.activityItems).values([newItem(appId, 1, { authorId: 1 })]);
    await app.insert(schema.activityItems).values([newItem(appId, 2, { authorId: null })]);
    await app
      .insert(schema.appContributors)
      .values({ appId, githubUserId: 2, commits: 1, rank: 1 });
    const remove = (id: number) =>
      answer(app.delete(schema.githubUsers).where(eq(schema.githubUsers.githubUserId, id)));

    expect(await remove(1)).toBe(FOREIGN_KEY);
    expect(await remove(2)).toBe(FOREIGN_KEY);
    await app.delete(schema.apps);
    expect(await remove(1)).toBe("accepted");
    expect(await remove(2)).toBe("accepted");
  });

  test("an app has contributors of rank 1 to 10", async () => {
    const database = await postgres.createDatabase();
    const appId = await insertApp(database);
    const insert = async (githubUserId: number, rank: number) => {
      await insertUser(database, githubUserId);
      return answer(
        database.app
          .insert(schema.appContributors)
          .values({ appId, githubUserId, commits: 1, rank }),
      );
    };
    expect(await insert(1, 1)).toBe("accepted");
    expect(await insert(2, 10)).toBe("accepted");
    expect(await insert(3, 0)).toBe(CHECK);
    expect(await insert(4, 11)).toBe(CHECK);
  });
});

describe("history and usage", () => {
  test("a day of an app is stored once, with an unknown number empty", async () => {
    const database = await postgres.createDatabase();
    const { app } = database;
    const appId = await insertApp(database);
    const snapshot = (values: object) =>
      answer(app.insert(schema.metricSnapshots).values({ appId, day: DAY, ...values }));
    expect(await snapshot({ stars: -1 })).toBe(CHECK);
    expect(await snapshot({ stars: 5 })).toBe("accepted");
    expect(await snapshot({ stars: 6 })).toBe(UNIQUE);
    expect(await app.select().from(schema.metricSnapshots)).toEqual([
      { appId, day: DAY, stars: 5, forks: null, openIssues: null, contributors: null },
    ]);

    const starDay = (newStars: number) =>
      answer(app.insert(schema.starHistoryDays).values({ appId, day: DAY, newStars }));
    expect(await starDay(0)).toBe(CHECK);
    expect(await starDay(2)).toBe("accepted");
    expect(await starDay(2)).toBe(UNIQUE);
  });

  test("a backfill starts at page 1 and fails with a code", async () => {
    const database = await postgres.createDatabase();
    const { app } = database;
    const appId = await insertApp(database);
    await app.insert(schema.starBackfills).values({ appId, totalAtStart: 120 });
    expect(await app.select().from(schema.starBackfills)).toMatchObject([
      { status: "pending", nextPage: 1, totalAtStart: 120, historyTotal: null, errorCode: null },
    ]);
    const set = (values: object) => answer(app.update(schema.starBackfills).set(values));

    for (const errorCode of schema.SYNC_ERROR_CODES) {
      expect(await set({ status: "failed", errorCode })).toBe("accepted");
    }
    expect(await set({ errorCode: `GET /repos/${MARKER} gave 403` })).toBe(CHECK);
    expect(await set({ status: "paused" })).toBe(CHECK);
    expect(await set({ nextPage: 0 })).toBe(CHECK);
    expect(await set({ comparedTotal: -1 })).toBe(CHECK);
  });

  test("usage_events accepts the nine events and an object of fields, and cannot be changed", async () => {
    const { app, owner } = await postgres.createDatabase();
    const insert = (event: string, fields: unknown = {}) =>
      answer(
        app.insert(schema.usageEvents).values({ event: event as never, fields: fields as never }),
      );
    const events = schema.usageEvents.event.enumValues;
    expect(events).toHaveLength(9);
    for (const event of events) expect(await insert(event)).toBe("accepted");
    expect(await insert("page_viewed")).toBe(CHECK);
    expect(await insert("session_started", ["text"])).toBe(CHECK);
    expect(await answer(app.update(schema.usageEvents).set({ fields: {} }))).toBe(DENIED);
    expect(await answer(owner.update(schema.usageEvents).set({ fields: {} }))).toBe("accepted");
  });

  test("usage_daily_stats accepts only the listed metric names, with freshness_checks_in_limit and freshness_healthy_passed", async () => {
    // Without later migrations: `totals_done` belongs to RF-2, which is undecided, and T-114 would add it.
    const database = await postgres.createDatabase({ migrated: false });
    await applyMigrations({ connectionString: database.ownerUrl }, upToContent);
    const insert = (metric: string, value = 1) =>
      answer(
        database.owner
          .insert(schema.usageDailyStats)
          .values({ day: DAY, metric: metric as never, value }),
      );
    const syncs = ["scheduled", "manual", "webhook", "import"].flatMap((trigger) => [
      `sync_completed_${trigger}`,
      `sync_failed_${trigger}`,
    ]);
    const metrics = [
      "freshness_checks",
      "freshness_passed",
      "freshness_passed_raw",
      "freshness_checks_in_limit",
      "freshness_healthy_passed",
      ...syncs,
      "budget_share_peak",
    ];
    for (const metric of metrics) expect(await insert(metric, 0.25)).toBe("accepted");
    expect(await insert("freshness_checks")).toBe(UNIQUE);
    for (const metric of ["totals_done", MARKER, ""]) expect(await insert(metric)).toBe(CHECK);
    expect(await insert("budget_share_peak", -1)).toBe(CHECK);
  });
});
