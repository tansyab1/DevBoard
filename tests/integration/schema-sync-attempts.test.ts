import { sql } from "drizzle-orm";
import { expect, test } from "vitest";
import { applyMigrations, rollbackLastMigration } from "@/platform/db/migrator";
import { apps } from "@/platform/db/schema";
import { setupPostgres } from "./support/postgres";
import { copyMigrations } from "./support/schema";

const NAME = "0004_sync_attempts";
const SYNCED_AT = new Date("2026-12-24T12:00:00Z");

const postgres = setupPostgres();
/** This migration with those before it, so that later ones do not change what these tests see. */
const before = ["0001_roles", "0002_core", "0003_content"];
const upToContent = copyMigrations(...before);
const upToSyncAttempts = copyMigrations(...before, NAME);

test("existing apps get last_attempt_at from last_synced_at, and last_full_sync_at stays empty", async () => {
  const database = await postgres.createDatabase({ migrated: false });
  const options = { connectionString: database.ownerUrl };
  await applyMigrations(options, upToContent);
  // Not through Drizzle, because its schema already has the new columns. A hidden app counts too.
  await database.owner.execute(sql`
    INSERT INTO apps
      (github_repo_id, owner_login, name, is_private, is_archived, sync_slot, visibility, hidden_at, last_synced_at)
    VALUES
      (1, 'some-owner', 'synced', false, false, 0, 'visible', NULL, ${SYNCED_AT.toISOString()}),
      (2, 'some-owner', 'hidden', false, false, 0, 'hidden', now(), ${SYNCED_AT.toISOString()}),
      (3, 'some-owner', 'never-synced', false, false, 0, 'visible', NULL, NULL)`);

  expect(await applyMigrations(options, upToSyncAttempts)).toEqual([NAME]);

  const found = await database.app
    .select({
      name: apps.name,
      lastSyncedAt: apps.lastSyncedAt,
      lastAttemptAt: apps.lastAttemptAt,
      lastFullSyncAt: apps.lastFullSyncAt,
    })
    .from(apps)
    .orderBy(apps.githubRepoId);
  expect(found).toEqual([
    { name: "synced", lastSyncedAt: SYNCED_AT, lastAttemptAt: SYNCED_AT, lastFullSyncAt: null },
    { name: "hidden", lastSyncedAt: SYNCED_AT, lastAttemptAt: SYNCED_AT, lastFullSyncAt: null },
    { name: "never-synced", lastSyncedAt: null, lastAttemptAt: null, lastFullSyncAt: null },
  ]);
});

test("up, down, up gives the same schema", async () => {
  const database = await postgres.createDatabase({ migrated: false });
  const options = { connectionString: database.ownerUrl };
  await applyMigrations(options, upToContent);
  const original = await postgres.dumpSchema(database);

  expect(await applyMigrations(options, upToSyncAttempts)).toEqual([NAME]);
  const first = await postgres.dumpSchema(database);
  expect(await rollbackLastMigration(options, upToSyncAttempts)).toBe(NAME);
  expect(await postgres.dumpSchema(database)).toBe(original);
  await applyMigrations(options, upToSyncAttempts);
  expect(await postgres.dumpSchema(database)).toBe(first);

  // Two columns that may be empty, and nothing else.
  const originalLines = new Set(original.split("\n"));
  const added = first.split("\n").filter((line) => !originalLines.has(line));
  expect(added.map((line) => line.trim().replace(/,$/, ""))).toEqual([
    "last_attempt_at timestamp with time zone",
    "last_full_sync_at timestamp with time zone",
  ]);
});
