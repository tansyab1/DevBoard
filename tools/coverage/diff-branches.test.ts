import { execFile, execFileSync } from "node:child_process";
import { mkdir, mkdtemp, rename, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { pathToFileURL } from "node:url";
import { afterEach, beforeEach, describe, expect, test } from "vitest";

import { runDiffBranches } from "./diff-branches.mjs";

const SCRIPT = join(import.meta.dirname, "diff-branches.mjs");
const ARGS = ["lcov.info", "--base", "main", "--min", "80"];
const TEN_LINES = Array.from({ length: 10 }, (_, index) => `line${String(index + 1)}();`);

let parent: string;
let root: string;

beforeEach(async () => {
  parent = await mkdtemp(join(tmpdir(), "diff-branches-"));
  root = join(parent, "repo");
  await mkdir(root);
  git("init", "--quiet", "--initial-branch=main");
  await write("lib/a.ts", TEN_LINES);
  commit();
  git("switch", "--quiet", "--create", "work");
});

afterEach(async () => {
  await rm(parent, { recursive: true, force: true });
});

function git(...args: string[]) {
  const identity = ["-c", "user.name=Test", "-c", "user.email=test@example.invalid"];
  execFileSync("git", [...identity, "-c", "commit.gpgSign=false", ...args], { cwd: root });
}

async function write(file: string, lines: string[]) {
  await mkdir(dirname(join(root, file)), { recursive: true });
  await writeFile(join(root, file), `${lines.join("\n")}\n`);
}

function commit() {
  git("add", "--all");
  git("commit", "--quiet", "--message", "test");
}

/** The lines of `file`, with the given ones replaced. */
const changed = (...numbers: number[]) =>
  TEN_LINES.map((text, index) => (numbers.includes(index + 1) ? `changed();` : text));

type Branch = [line: number, taken: number];

function record(file: string, branches: Branch[]) {
  return [
    `SF:${file}`,
    "LF:0",
    "LH:0",
    ...branches.map(
      ([line, taken], index) => `BRDA:${String(line)},0,${String(index)},${String(taken)}`,
    ),
    `BRF:${String(branches.length)}`,
    `BRH:${String(branches.filter(([, taken]) => taken > 0).length)}`,
    "end_of_record\n",
  ].join("\n");
}

async function check(report: Record<string, Branch[]>, args = ARGS) {
  const text = Object.entries(report).map(([file, branches]) => record(file, branches));
  await writeFile(join(root, "lcov.info"), text.join(""));
  return runDiffBranches(args, root);
}

describe("the branches of changed lines", () => {
  test("an untested branch in a changed line fails", async () => {
    await write("lib/a.ts", changed(3));
    commit();
    const { code, text } = await check({
      "lib/a.ts": [
        [3, 1],
        [3, 0],
        [7, 1],
        [7, 1],
      ],
    });
    expect(code).toBe(1);
    expect(text).toContain("lib/a.ts:3: 1 of 2 branches is not tested");
    expect(text).toContain("50.00% (1 of 2)");
  });

  test("an untested branch in an unchanged line does not count", async () => {
    await write("lib/a.ts", changed(3));
    commit();
    expect(
      await check({
        "lib/a.ts": [
          [3, 1],
          [7, 0],
        ],
      }),
    ).toMatchObject({ code: 0 });
  });

  test("exactly the minimum passes, and just below it fails without rounding", async () => {
    await write("lib/a.ts", changed(3));
    commit();
    const branches = (covered: number, total: number): Branch[] =>
      Array.from({ length: total }, (_, index) => [3, index < covered ? 1 : 0]);
    expect(await check({ "lib/a.ts": branches(8, 10) })).toMatchObject({ code: 0 });
    const below = await check({ "lib/a.ts": branches(79_999, 100_000) });
    expect(below.code).toBe(1);
    expect(below.text).toContain("79.99%");
  });

  test("changes that are not committed count", async () => {
    await write("lib/a.ts", changed(3));
    expect(await check({ "lib/a.ts": [[3, 0]] })).toMatchObject({ code: 1 });
  });

  test("a new file that git does not track yet counts in full", async () => {
    await write("lib/new file.ts", TEN_LINES);
    expect(await check({ "lib/a.ts": [], "lib/new file.ts": [[9, 0]] })).toMatchObject({ code: 1 });
  });

  test("a new file that git ignores by accident counts too", async () => {
    await writeFile(join(root, ".gitignore"), "coverage/\n");
    await write("tools/coverage/a.mjs", TEN_LINES);
    commit();
    expect(await check({ "tools/coverage/a.mjs": [[9, 0]] })).toMatchObject({ code: 1 });
  });

  test("changes on the base after the branch point do not count", async () => {
    await write("lib/b.ts", TEN_LINES);
    commit();
    git("switch", "--quiet", "main");
    await write("lib/a.ts", changed(3));
    commit();
    git("switch", "--quiet", "work");
    const report: Record<string, Branch[]> = { "lib/a.ts": [[3, 0]], "lib/b.ts": [[1, 1]] };
    expect(await check(report)).toMatchObject({ code: 0 });
  });

  test("a renamed file counts only its changed lines", async () => {
    await rename(join(root, "lib/a.ts"), join(root, "lib/b.ts"));
    await write("lib/b.ts", changed(3));
    commit();
    expect(
      await check({
        "lib/b.ts": [
          [3, 1],
          [7, 0],
        ],
      }),
    ).toMatchObject({ code: 0 });
    expect(
      await check({
        "lib/b.ts": [
          [3, 0],
          [7, 1],
        ],
      }),
    ).toMatchObject({ code: 1 });
  });

  test("a deleted file does not count", async () => {
    await rm(join(root, "lib/a.ts"));
    await write("lib/b.ts", ["other();"]);
    commit();
    expect(await check({ "lib/b.ts": [[1, 1]] })).toMatchObject({ code: 0 });
  });

  test("lines that moved to another file count there", async () => {
    await write("lib/a.ts", TEN_LINES.slice(0, 7));
    await write("lib/b.ts", TEN_LINES.slice(7));
    commit();
    const { code, text } = await check({ "lib/a.ts": [[7, 0]], "lib/b.ts": [[2, 0]] });
    expect(code).toBe(1);
    expect(text).toContain("lib/b.ts:2:");
    expect(text).not.toContain("lib/a.ts");
  });

  test("changed files without branches pass and say so", async () => {
    await write("lib/a.ts", changed(3));
    commit();
    expect(await check({ "lib/a.ts": [] })).toEqual({
      code: 0,
      text: "The changed lines have no branches. Changed files that coverage measures: 1.",
    });
  });

  test("a changed file that the report does not hold fails", async () => {
    await write("lib/a.ts", changed(3));
    commit();
    const { code, text } = await check({ "lib/other.ts": [[1, 1]] });
    expect(code).toBe(1);
    expect(text).toContain("lib/a.ts is not in the report");
  });

  test("changed files that coverage does not measure do not count", async () => {
    await write("lib/a.test.ts", TEN_LINES);
    await write("docs/a.md", TEN_LINES);
    commit();
    expect(await check({ "lib/a.ts": [[1, 0]] })).toMatchObject({ code: 0 });
  });

  test("a changed line that looks like a file header does not hide later lines", async () => {
    await write("lib/a.ts", ["++ b/lib/other.ts", ...TEN_LINES.slice(1, 6), "changed();"]);
    commit();
    expect(await check({ "lib/a.ts": [[7, 0]] })).toMatchObject({ code: 1 });
  });

  test("git settings and attributes do not change the result", async () => {
    git("config", "diff.noprefix", "true");
    git("config", "diff.context", "5");
    git("config", "diff.interHunkContext", "20");
    git("config", "color.ui", "always");
    await writeFile(join(root, ".gitattributes"), "*.ts -diff\n");
    await write("lib/a.ts", changed(1, 9));
    commit();
    expect(
      await check({
        "lib/a.ts": [
          [5, 0],
          [9, 1],
        ],
      }),
    ).toMatchObject({ code: 0 });
    expect(await check({ "lib/a.ts": [[9, 0]] })).toMatchObject({ code: 1 });
  });

  test("names with letters outside ASCII count, and names that git escapes fail", async () => {
    await write("lib/é.ts", TEN_LINES);
    commit();
    expect(await check({ "lib/é.ts": [[1, 0]] })).toMatchObject({ code: 1 });
    await write('lib/"q".ts', TEN_LINES);
    commit();
    const { code, text } = await check({ "lib/é.ts": [[1, 1]] });
    expect(code).toBe(2);
    expect(text).toContain("cannot be read");
  });
});

describe("a comparison that is not possible", () => {
  test("a missing report fails", () => {
    const { code, text } = runDiffBranches(ARGS, root);
    expect(code).toBe(2);
    expect(text).toContain("lcov.info cannot be read");
  });

  test("an unknown base fails", async () => {
    const args = ["lcov.info", "--base", "origin/none", "--min", "80"];
    const { code, text } = await check({ "lib/a.ts": [] }, args);
    expect(code).toBe(2);
    expect(text).toContain("The base origin/none is not known");
  });

  test("a base without a common commit fails", async () => {
    git("switch", "--quiet", "--orphan", "alone");
    await write("lib/b.ts", TEN_LINES);
    commit();
    const { code, text } = await check({ "lib/b.ts": [] });
    expect(code).toBe(2);
    expect(text).toContain("no common commit");
  });

  test("a shallow clone fails", async () => {
    await write("lib/a.ts", changed(3));
    commit();
    const clone = join(parent, "clone");
    git("clone", "--quiet", "--depth=1", pathToFileURL(root).href, clone);
    root = clone;
    const { code, text } = await check({ "lib/a.ts": [] }, [
      "lcov.info",
      "--base",
      "HEAD",
      "--min",
      "80",
    ]);
    expect(code).toBe(2);
    expect(text).toContain("shallow clone");
  });

  test("a folder without git fails", async () => {
    await rm(join(root, ".git"), { recursive: true });
    expect(await check({ "lib/a.ts": [] })).toMatchObject({ code: 2 });
  });

  test.each([
    ["no report", ["--base", "main", "--min", "80"]],
    ["two reports", ["a", "b", "--base", "main", "--min", "80"]],
    ["no base", ["lcov.info", "--min", "80"]],
    ["no minimum", ["lcov.info", "--base", "main"]],
    ["an empty minimum", ["lcov.info", "--base", "main", "--min", ""]],
    ["a minimum that is no number", ["lcov.info", "--base", "main", "--min", "high"]],
    ["a minimum above 100", ["lcov.info", "--base", "main", "--min", "101"]],
    ["an unknown option", [...ARGS, "--force"]],
  ])("%s shows the usage", (_name, args) => {
    const { code, text } = runDiffBranches(args, root);
    expect(code).toBe(2);
    expect(text).toContain("Usage: ");
  });

  test("the command ends with a code that is not 0", async () => {
    const code = await new Promise((resolve) => {
      execFile(
        process.execPath,
        [SCRIPT, "none.info", "--base", "HEAD", "--min", "80"],
        (error) => {
          resolve(error?.code);
        },
      );
    });
    expect(code).toBe(2);
  });
});
