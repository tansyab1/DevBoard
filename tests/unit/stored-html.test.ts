import { readFileSync } from "node:fs";
import { execFileSync } from "node:child_process";
import { expect, test } from "vitest";
import { RENDERER_VERSION, SAFE_SINCE_VERSION } from "@/platform/markdown";

/*
 * Stored HTML can be older than a repair of the pipeline. Only `readDocuments()` and `readReleaseNotes()` hand it
 * out, because they look at its version. This finds code that reads the columns itself. The lint rule for
 * `as SanitisedHtml` and the type of `Prose` are the second barrier.
 */

const READER = "features/repo-content/infrastructure/documents.ts";
/** These write the columns, and read them only to write them again. */
const NOTES = [READER, "features/sync/infrastructure/store.ts", "platform/db/schema/content.ts"];
/** These read other columns of the files. */
const OTHER_COLUMNS = [
  "features/packages/application/lookup.ts",
  "features/portfolio/infrastructure/overview.ts",
  "features/repo-content/application/ports/app-settings.ts",
  "features/sync/application/sync-app.ts",
];

const files = execFileSync("git", [
  "ls-files",
  "-co",
  "--exclude-standard",
  "app",
  "features",
  "platform",
  "worker",
])
  .toString()
  .split("\n")
  .filter((path) => /\.tsx?$/.test(path) && !/\.test\.tsx?$/.test(path));
const textOf = (path: string) => readFileSync(path, "utf8");
const having = (pattern: RegExp) => files.filter((path) => pattern.test(textOf(path)));

test("nobody else touches the HTML of release notes", () => {
  expect(files.length).toBeGreaterThan(300);
  expect(having(/notesHtml|notes_html/).toSorted()).toEqual(NOTES.toSorted());
});

test("nobody else reads the files, or only columns without HTML", () => {
  const known = [READER, "platform/db/schema/content.ts", ...OTHER_COLUMNS];
  expect(having(/\brepoDocuments\b|(?:from|join|update) repo_documents\b/).toSorted()).toEqual(
    known.toSorted(),
  );
  for (const path of OTHER_COLUMNS) expect(textOf(path), path).not.toMatch(/\bhtml\b/i);
});

test("nobody reads whole rows of these tables, which hold the HTML too", () => {
  const whole = having(/\.select\(\)\s*\.from\((?:repoDocuments|releases)\)/);
  expect(whole).toEqual([READER]);
});

test("what this pipeline makes is safe", () => {
  expect(SAFE_SINCE_VERSION).toBeGreaterThan(0);
  expect(SAFE_SINCE_VERSION).toBeLessThanOrEqual(RENDERER_VERSION);
});
