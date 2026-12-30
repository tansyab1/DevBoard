import { getTableName, sql } from "drizzle-orm";
import { describe, expect, test } from "vitest";
import { openDatabase, type Database } from "@/platform/db";
import * as schema from "@/platform/db/schema";
import { createFactories } from "@/tests/factories";
import { insertRows, signInOwner, writeRows } from "@/tests/factories/write";
import { LOAD_FIXTURE_COUNTS, loadFixture } from "@/tests/load/fixture";
import { OWNER_ROLE, RUNTIME_ROLE, setupPostgres, type TestDatabase } from "./support/postgres";
import { rows } from "./support/schema";

const NOW = new Date("2026-03-01T12:00:00.000Z");
const FIXTURE_LIMIT_MS = 60_000;

const postgres = setupPostgres();

const countOf = async (database: Database, table: string): Promise<number> => {
  const [row] = await rows<{ count: number }>(
    database,
    sql`select count(*)::int as count from ${sql.identifier(table)}`,
  );
  return row?.count ?? -1;
};

/** A checksum of all rows of every table, with the columns that the database could have filled itself. */
async function contentOf({ owner }: TestDatabase): Promise<Record<string, string | null>> {
  const tables = await rows<{ name: string }>(
    owner,
    sql`select tablename as name from pg_tables where schemaname = 'public' order by tablename`,
  );
  const sums: Record<string, string | null> = {};
  for (const { name } of tables) {
    const [sum] = await rows<{ sum: string | null }>(
      owner,
      sql`select md5(string_agg(t::text, E'\n' order by t::text)) as sum from ${sql.identifier(name)} t`,
    );
    sums[name] = sum?.sum ?? null;
  }
  return sums;
}

test("each factory builds a valid row, and the runtime role may write it", async () => {
  const { app: database } = await postgres.createDatabase();
  const make = createFactories({ now: NOW });
  const app = make.app();
  const hidden = make.app({ visibility: "hidden" });
  const user = make.githubUser();
  const run = make.syncRun();
  const item = make.activityItem(app, { authorId: user.githubUserId });
  const merged = make.activityItem(app, { state: "merged" });

  await signInOwner(database, make.ownerProfile());
  await writeRows(database, async (transaction) => {
    await insertRows(transaction, schema.apps, [app, hidden]);
    await insertRows(transaction, schema.grantedRepositories, [make.grantedRepository(app)]);
    await insertRows(transaction, schema.syncRuns, [run]);
    await insertRows(transaction, schema.syncRunItems, [make.syncRunItem(run, app)]);
    await insertRows(transaction, schema.githubUsers, [user]);
    await insertRows(transaction, schema.activityItems, [item, merged]);
    await insertRows(transaction, schema.inboxDismissals, [make.inboxDismissal(item)]);
    await insertRows(transaction, schema.appContributors, [make.appContributor(app, user)]);
    await insertRows(transaction, schema.repoDocuments, [make.repoDocument(app)]);
    await insertRows(transaction, schema.milestones, [make.milestone(app), make.milestone(app)]);
    await insertRows(transaction, schema.releases, [make.release(app), make.release(app)]);
    await insertRows(transaction, schema.packages, [
      make.package(app),
      make.package(app, { lookupStatus: "private_not_checked" }),
    ]);
    await insertRows(transaction, schema.metricSnapshots, [make.metricSnapshot(app)]);
    await insertRows(transaction, schema.starHistoryDays, [make.starHistoryDay(app)]);
    await insertRows(transaction, schema.starBackfills, [make.starBackfill(app)]);
    await insertRows(transaction, schema.usageEvents, [make.usageEvent(), make.usageEvent()]);
    // Nothing to insert is not an error.
    await insertRows(transaction, schema.apps, []);
  });

  expect(await database.select().from(schema.apps).orderBy(schema.apps.githubRepoId)).toEqual([
    app,
    hidden,
  ]);
  expect(await database.select().from(schema.inboxDismissals)).toHaveLength(1);
});

test("rows are not written before the sign-in, as in the product", async () => {
  const { app: database } = await postgres.createDatabase();
  const app = createFactories({ now: NOW }).app();
  await expect(
    writeRows(database, (transaction) => insertRows(transaction, schema.apps, [app])),
  ).rejects.toThrow("unconfigured");
  expect(await countOf(database, "apps")).toBe(0);
});

describe("the load fixture", () => {
  test("has the documented counts, twice the same content, and loads in under a minute", async () => {
    const [first, second] = [await postgres.createDatabase(), await postgres.createDatabase()];

    const start = performance.now();
    await loadFixture(first.app, { now: NOW });
    const durationMs = performance.now() - start;
    await loadFixture(second.app, { now: NOW });

    for (const [key, count] of Object.entries(LOAD_FIXTURE_COUNTS)) {
      const table = getTableName(schema[key as keyof typeof LOAD_FIXTURE_COUNTS]);
      expect(await countOf(first.owner, table), table).toBe(count);
    }
    expect(await contentOf(first)).toEqual(await contentOf(second));
    expect(durationMs).toBeLessThan(FIXTURE_LIMIT_MS);
    process.stdout.write(`The load fixture took ${Math.round(durationMs)} ms.\n`);
  });

  test("refuses a database that is not empty, and leaves it as it is", async () => {
    const database = await postgres.createDatabase();
    const make = createFactories({ now: NOW });
    await signInOwner(database.app, make.ownerProfile());
    const before = await contentOf(database);
    await expect(loadFixture(database.app, { now: NOW })).rejects.toThrow("not empty");
    expect(await contentOf(database)).toEqual(before);
  });

  test.each(["devboard", "latest_devboard", "test"])(
    "refuses a database with the name %s, also an empty one",
    async (name) => {
      await postgres.asSuperuser(
        `CREATE DATABASE ${name} OWNER ${OWNER_ROLE} TEMPLATE devboard_template`,
      );
      await postgres.asSuperuser(`GRANT CONNECT ON DATABASE ${name} TO ${RUNTIME_ROLE}`);
      const { appUrl, name: testName } = await postgres.createDatabase();
      const databaseUrl = appUrl.replace(testName, name);
      const database = openDatabase("web", { environment: "test", databaseUrl });
      try {
        await expect(loadFixture(database, { now: NOW })).rejects.toThrow("not a test database");
        expect(await countOf(database, "owner_profile")).toBe(0);
      } finally {
        await database.$client.end();
      }
    },
  );
});
