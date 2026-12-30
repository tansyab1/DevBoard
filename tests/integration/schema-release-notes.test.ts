import { sql } from "drizzle-orm";
import { expect, test } from "vitest";
import { applyMigrations, rollbackLastMigration } from "@/platform/db/migrator";
import { releases, repoDocuments } from "@/platform/db/schema";
import { setupPostgres } from "./support/postgres";
import { answer, CHECK, copyMigrations, insertApp } from "./support/schema";

const NAME = "0005_release_notes";
const PUBLISHED_AT = new Date("2026-12-24T12:00:00Z");

const postgres = setupPostgres();
/** This migration with those before it, so that later ones do not change what these tests see. */
const before = ["0001_roles", "0002_core", "0003_content", "0004_sync_attempts"];
const upToSyncAttempts = copyMigrations(...before);
const upToReleaseNotes = copyMigrations(...before, NAME);

/** Counts equal lines, because `repo_documents` already has columns with the same names and types. */
function addedLines(original: string, changed: string): string[] {
  const linesOf = (dump: string) => dump.split("\n").map((line) => line.trim().replace(/,$/, ""));
  const left = new Map<string, number>();
  for (const line of linesOf(original)) left.set(line, (left.get(line) ?? 0) + 1);
  return linesOf(changed).filter((line) => {
    const count = left.get(line) ?? 0;
    left.set(line, count - 1);
    return count <= 0;
  });
}

test("both columns are empty for existing releases", async () => {
  const database = await postgres.createDatabase({ migrated: false });
  const options = { connectionString: database.ownerUrl };
  await applyMigrations(options, upToSyncAttempts);
  const appId = await insertApp(database);
  // Not through Drizzle, because its schema already has the new columns.
  await database.owner.execute(sql`
    INSERT INTO releases
      (app_id, github_release_id, tag, published_at, is_prerelease, notes_source, notes_html, url)
    VALUES
      (${appId}, 1, 'v1', ${PUBLISHED_AT.toISOString()}, false, 'Notes', '<p>Notes</p>', 'https://github.example/1'),
      (${appId}, 2, 'v2', ${PUBLISHED_AT.toISOString()}, false, NULL, NULL, 'https://github.example/2')`);

  expect(await applyMigrations(options, upToReleaseNotes)).toEqual([NAME]);

  const existing = {
    appId,
    publishedAt: PUBLISHED_AT,
    isPrerelease: false,
    rendererVersion: null,
    warningCode: null,
  };
  expect(await database.app.select().from(releases).orderBy(releases.githubReleaseId)).toEqual([
    {
      ...existing,
      githubReleaseId: 1,
      tag: "v1",
      notesSource: "Notes",
      notesHtml: "<p>Notes</p>",
      url: "https://github.example/1",
    },
    {
      ...existing,
      githubReleaseId: 2,
      tag: "v2",
      notesSource: null,
      notesHtml: null,
      url: "https://github.example/2",
    },
  ]);
});

test("warning_code takes the same codes as repo_documents and refuses a sentence", async () => {
  const database = await postgres.createDatabase();
  const appId = await insertApp(database);
  let made = 0;
  const insertBoth = async (warningCode: string | null) => {
    const id = ++made;
    return {
      release: await answer(
        database.app.insert(releases).values({
          appId,
          githubReleaseId: id,
          tag: `v${id}`,
          publishedAt: PUBLISHED_AT,
          isPrerelease: false,
          url: `https://github.example/${id}`,
          warningCode,
        }),
      ),
      document: await answer(
        database.app
          .insert(repoDocuments)
          .values({ appId, path: `${id}.md`, blobSha: "abc", byteSize: 1, warningCode }),
      ),
    };
  };

  const longest = "a".repeat(40);
  for (const code of [null, "too_large", "too_slow", "failed", longest]) {
    expect(await insertBoth(code), String(code)).toEqual({
      release: "accepted",
      document: "accepted",
    });
  }
  for (const text of ["The notes are too large.", "Too_large", "", `${longest}a`]) {
    expect(await insertBoth(text), text).toEqual({ release: CHECK, document: CHECK });
  }

  const stored = await database.app
    .select({ code: releases.warningCode })
    .from(releases)
    .orderBy(releases.githubReleaseId);
  expect(stored.map(({ code }) => code)).toEqual([
    null,
    "too_large",
    "too_slow",
    "failed",
    longest,
  ]);
});

test("up, down, up gives the same schema", async () => {
  const database = await postgres.createDatabase({ migrated: false });
  const options = { connectionString: database.ownerUrl };
  await applyMigrations(options, upToSyncAttempts);
  const original = await postgres.dumpSchema(database);

  expect(await applyMigrations(options, upToReleaseNotes)).toEqual([NAME]);
  const first = await postgres.dumpSchema(database);
  expect(await rollbackLastMigration(options, upToReleaseNotes)).toBe(NAME);
  expect(await postgres.dumpSchema(database)).toBe(original);
  await applyMigrations(options, upToReleaseNotes);
  expect(await postgres.dumpSchema(database)).toBe(first);

  // Two columns that may be empty, the check of the code, no samples of it, and nothing else.
  expect(addedLines(original, first).toSorted()).toEqual([
    "ALTER TABLE ONLY public.releases ALTER COLUMN warning_code SET STATISTICS 0;",
    "CONSTRAINT releases_warning_code CHECK ((warning_code ~ '^[a-z_]{1,40}$'::text))",
    "renderer_version integer",
    "warning_code text",
  ]);
});
