import { sql } from "drizzle-orm";
import { cpSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll } from "vitest";
import type { Database } from "@/platform/db";
import { apps } from "@/platform/db/schema";
import type { TestDatabase } from "./postgres";

/** SQLSTATEs that the tests of the schema expect. */
export const CHECK = "23514";
export const UNIQUE = "23505";
export const FOREIGN_KEY = "23503";
export const DENIED = "42501";

/**
 * A folder with only these migrations, so that later ones do not change what a test sees. It is removed
 * after the last test of the file.
 */
export function copyMigrations(...names: string[]): string {
  const folder = mkdtempSync(join(tmpdir(), "devboard-schema-"));
  afterAll(() => rmSync(folder, { recursive: true, force: true }));
  for (const name of names) {
    cpSync(join("db", "migrations", name), join(folder, name), { recursive: true });
  }
  return folder;
}

export async function rows<T extends Record<string, unknown>>(
  database: Database,
  query: ReturnType<typeof sql>,
): Promise<T[]> {
  return (await database.execute(query)).rows as T[];
}

/** The SQLSTATE that PostgreSQL answers, or "accepted". */
export async function answer(statement: PromiseLike<unknown>): Promise<unknown> {
  try {
    await statement;
    return "accepted";
  } catch (error) {
    return ((error as Error).cause as { code?: unknown }).code;
  }
}

/** Fails the test if a value that must be there is missing. */
export function present<T>(value: T | null | undefined): T {
  if (value === null || value === undefined) throw new Error("The value is missing");
  return value;
}

let repositories = 0;
export const newApp = (values: Partial<typeof apps.$inferInsert> = {}) => ({
  githubRepoId: ++repositories,
  ownerLogin: "some-owner",
  name: `repo-${repositories}`,
  isPrivate: false,
  isArchived: false,
  syncSlot: 0.5,
  ...values,
});

export async function insertApp(
  { app }: TestDatabase,
  values: Parameters<typeof newApp>[0] = {},
): Promise<string> {
  const [row] = await app.insert(apps).values(newApp(values)).returning({ id: apps.id });
  return present(row).id;
}

/**
 * The rights of the runtime role on every table, view and sequence, also one without a right, so that a
 * forgotten one fails.
 */
export async function runtimeRights({ owner }: TestDatabase): Promise<Record<string, string>> {
  const found = await rows<{ name: string; rights: string }>(
    owner,
    sql`
      SELECT c.oid::regclass::text AS name, concat_ws(', ',
        (SELECT string_agg(a.privilege_type, ', ' ORDER BY a.privilege_type)
          FROM aclexplode(c.relacl) a
          WHERE a.grantee IN (0, 'devboard_app'::regrole)),
        (SELECT string_agg(a.privilege_type || ' ' || t.attname, ', ' ORDER BY t.attname)
          FROM pg_attribute t, aclexplode(t.attacl) a
          WHERE t.attrelid = c.oid AND a.grantee IN (0, 'devboard_app'::regrole))) AS rights
      FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
      WHERE c.relkind IN ('r', 'p', 'v', 'm', 'S', 'f')
        AND n.nspname !~ '^pg_' AND n.nspname <> 'information_schema'`,
  );
  return Object.fromEntries(found.map(({ name, rights }) => [name, rights]));
}

/** Every column and every index expression that can hold text, whatever its source. */
export async function textColumns({
  owner,
}: TestDatabase): Promise<{ name: string; sampled: boolean }[]> {
  return rows(
    owner,
    sql`
      SELECT c.relname || '.' || a.attname AS name,
        a.attstattarget IS DISTINCT FROM 0 AS sampled
      FROM pg_class c JOIN pg_attribute a ON a.attrelid = c.oid
      LEFT JOIN pg_index i ON i.indexrelid = c.oid
      WHERE c.relnamespace = 'public'::regnamespace AND a.attnum > 0 AND NOT a.attisdropped
        AND a.atttypid::regtype::text ~ '^(text|character|json|xml|bytea|name|"char")'
        AND (c.relkind IN ('r', 'p') OR (i.indkey[a.attnum - 1] = 0))`,
  );
}

/** All samples that PostgreSQL keeps of the tables in `public`, as one text. */
export async function plannerSamples({ owner }: TestDatabase): Promise<string> {
  const [found] = await rows<{ text: string | null }>(
    owner,
    sql`SELECT string_agg(pg_stats::text, ' ') AS text FROM pg_stats WHERE schemaname = 'public'`,
  );
  return found?.text ?? "";
}
