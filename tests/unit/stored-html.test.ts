import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { describe, expect, test } from "vitest";
import { RENDERER_VERSION, SAFE_SINCE_VERSION } from "@/platform/markdown";

/*
 * Stored HTML can be older than a repair of the pipeline. Only `readDocuments()` and `readReleaseNotes()` hand it
 * out, because they look at its version. So this knows every file that can reach the two tables that hold it, and a
 * new one has to be added here. The lint rule for `as SanitisedHtml` and the type of `Prose` are the second barrier.
 */

const READER = "features/repo-content/infrastructure/documents.ts";
const SCHEMA = "platform/db/schema/content.ts";
/** It takes the HTML of notes only to store it again. */
const WRITER = "features/sync/infrastructure/store.ts";
/** These read other columns of the files. */
const OTHER_COLUMNS = [
  "features/packages/application/lookup.ts",
  "features/portfolio/infrastructure/overview.ts",
  "features/repo-content/application/ports/app-settings.ts",
  "features/sync/application/sync-app.ts",
];

const TABLES = /\b(?:releases|repoDocuments)\b/;
const FROM_SCHEMA = /\b(?:import|export)\b([^;"']*?)\bfrom\s*["'][^"']*\bdb\/schema\b[^"']*["']/g;
const OTHER_WAYS = [
  /\bimport\(\s*["'][^"']*\bdb\/schema\b/,
  /\.query\s*(?:\.\s*|\[\s*["'])(?:releases|repoDocuments)\b/,
  /\b(?:from|join|update|into|table)\s+(?:only\s+)?(?:"?\w+"?\s*\.\s*)?"?(?:releases|repo_documents)\b/i,
  /notesHtml|notes_html/i,
];
/** Whether code can reach one of the tables: by the schema, by `db.query` or by SQL of its own. */
function canReach(code: string): boolean {
  const imported = [...code.matchAll(FROM_SCHEMA)].map(([, names = ""]) => names);
  return (
    imported.some((names) => names.includes("*") || TABLES.test(names)) ||
    OTHER_WAYS.some((way) => way.test(code))
  );
}
/** Whole rows hold the HTML too, also without its name. */
const WHOLE_ROWS =
  /\.select(?:Distinct)?\(\s*\)|\bselectDistinctOn\(\s*\[[^\]]*\]\s*\)|getTableColumns|\.\*/;

const isCode = (path: string) =>
  /\.(?:tsx?|mjs)$/.test(path) &&
  !/\.(?:test|fixture)\.tsx?$/.test(path) &&
  !/^(?:tests|tools)\//.test(path);
const files = execFileSync("git", ["ls-files", "-co", "--exclude-standard"])
  .toString()
  .split("\n")
  .filter(isCode);
const textOf = (path: string) => readFileSync(path, "utf8");

const SCHEMA_IMPORT = 'from "@/platform/db/schema";';
describe("a new reader is found", () => {
  test.each([
    ["whole rows", `import { releases } ${SCHEMA_IMPORT} db.select().from(releases)`],
    [
      "a join",
      `import { apps, releases } ${SCHEMA_IMPORT} db.select().from(apps).leftJoin(releases, on)`,
    ],
    [
      "all columns",
      `import {\n  repoDocuments,\n} ${SCHEMA_IMPORT} getTableColumns(repoDocuments)`,
    ],
    ["another name", `import { releases as r } ${SCHEMA_IMPORT} db.selectDistinct().from(r)`],
    ["the whole schema", `import * as schema ${SCHEMA_IMPORT}`],
    ["a relative path", 'import { releases } from "../../platform/db/schema/content";'],
    ["an export", `export { releases } ${SCHEMA_IMPORT}`],
    ["a late import", 'const { releases } = await import("@/platform/db/schema");'],
    ["a relational query", "db.query.releases.findMany()"],
    ["a relational query of files", 'db.query["repoDocuments"].findFirst()'],
    ["raw SQL", "sql`select * from releases`"],
    ["raw SQL in upper case", "sql`SELECT * FROM REPO_DOCUMENTS`"],
    ["raw SQL with a schema", "sql`select html from public.repo_documents`"],
    ["raw SQL with quotes", 'sql`select * from "public"."releases" where true`'],
    ["raw SQL with a join", "sql`select r.* from apps a\n  join releases r on true`"],
  ])("by %s", (_name, code) => {
    expect(canReach(code)).toBe(true);
  });

  test.each([
    ["other tables", `import { apps } ${SCHEMA_IMPORT} db.select().from(apps)`],
    [
      "the releases of GitHub",
      'import { readReleases } from "@/platform/github/reads"; releases.data',
    ],
    [
      "the reader",
      'import { readDocuments } from "@/features/repo-content/infrastructure/documents";',
    ],
  ])("but not %s", (_name, code) => {
    expect(canReach(code)).toBe(false);
  });

  test("in every folder of the app", () => {
    for (const folder of [
      "app",
      "components",
      "db",
      "features",
      "hooks",
      "lib",
      "platform",
      "worker",
    ]) {
      expect(
        files.some((path) => path.startsWith(`${folder}/`)),
        folder,
      ).toBe(true);
    }
  });
});

test("nobody else reaches the tables with the HTML", () => {
  const known = [READER, SCHEMA, WRITER, ...OTHER_COLUMNS];
  expect(files.filter((path) => canReach(textOf(path))).toSorted()).toEqual(known.toSorted());
});

test.each(OTHER_COLUMNS)("%s reads only columns without HTML", (path) => {
  expect(textOf(path)).not.toMatch(/\bhtml\b|notes_?html/i);
  expect(textOf(path)).not.toMatch(WHOLE_ROWS);
});

test("what this pipeline makes is safe", () => {
  expect(SAFE_SINCE_VERSION).toBeGreaterThan(0);
  expect(SAFE_SINCE_VERSION).toBeLessThanOrEqual(RENDERER_VERSION);
});
