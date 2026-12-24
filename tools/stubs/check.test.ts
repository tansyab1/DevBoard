import { execFile } from "node:child_process";
import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { afterEach, beforeEach, describe, expect, test } from "vitest";

import { findProblems, runCheck } from "./check.mjs";

const ROOT = join(import.meta.dirname, "..", "..");
const SCRIPT = join(import.meta.dirname, "check.mjs");

const TASKS = `| ID | Task | Req | Depends on | Files / area | Size | Parallel | Status |
|---|---|---|---|---|---|---|---|
| T-001 | Makes the stubs | NR-021 | — | \`lib/a.ts\` | S | M0.1 | done |
| T-002 | Replaces a | NR-021 | T-001 | \`lib/a.ts\` | S | [P] M2.1 | done |
| T-003 | Replaces b | NR-021 | T-001 | \`lib/b.ts\` | S | [P] M2.2 | blocked (RF-1) |
| T-004 | Makes a late stub | NR-021 | — | \`lib/c.ts\` | S | M3.1 | todo |
| T-005 | Replaces the late stub | NR-021 | T-004 | \`lib/c.ts\` | S | M10.1 | todo |
`;
const A = { file: "lib/a.ts", createdBy: "T-001", replacedBy: "T-002" };
const B = { file: "lib/b.ts", createdBy: "T-001", replacedBy: "T-003" };
const C = { file: "lib/c.ts", createdBy: "T-004", replacedBy: "T-005" };
const stub = (task: string) => `/** @stub ${task} */\nexport const a = 1;\n`;
const REAL = "export const a = 2;\n";

let root: string;

beforeEach(async () => {
  root = await mkdtemp(join(tmpdir(), "stubs-"));
  await write({ "specs/tasks.md": TASKS });
});

afterEach(async () => {
  await rm(root, { recursive: true, force: true });
});

async function write(files: Record<string, string>) {
  for (const [path, content] of Object.entries(files)) {
    await mkdir(dirname(join(root, path)), { recursive: true });
    await writeFile(join(root, path), content);
  }
}

async function check(milestone: number, list: unknown[], files: Record<string, string>) {
  await write({ "tools/stubs/stubs.json": JSON.stringify(list), ...files });
  return findProblems({ root, milestone });
}

describe("the stub check", () => {
  test("a stub whose milestone has ended fails", async () => {
    const files = { "lib/a.ts": stub("T-002") };
    expect(await check(2, [A], files)).toEqual([
      "lib/a.ts is still a stub. T-002 replaces it in M2.",
    ]);
    expect(await check(3, [A], files)).toHaveLength(1);
  });

  test("a stub may stay until its milestone ends", async () => {
    expect(await check(1, [A], { "lib/a.ts": stub("T-002") })).toEqual([]);
  });

  test("a replaced stub passes", async () => {
    expect(await check(2, [A], { "lib/a.ts": REAL })).toEqual([]);
  });

  test("a marked stub that is not listed fails", async () => {
    const files = { "app/(owner)/_slots/x.tsx": stub("T-002"), "proxy.ts": stub("T-003") };
    expect(await check(0, [], files)).toEqual([
      "app/(owner)/_slots/x.tsx is marked as a stub, but tools/stubs/stubs.json does not list it.",
      "proxy.ts is marked as a stub, but tools/stubs/stubs.json does not list it.",
    ]);
  });

  test("a stub without its marker fails while its task is not done", async () => {
    expect(await check(2, [B], { "lib/b.ts": REAL })).toEqual([
      "lib/b.ts has no marker, but T-003, which replaces it, is not done.",
    ]);
  });

  test("a marker with another task, or with none, fails", async () => {
    expect(await check(0, [A], { "lib/a.ts": stub("T-003") })).toEqual([
      "lib/a.ts names another task than tools/stubs/stubs.json. Expected: @stub T-002.",
    ]);
    expect(await check(0, [A], { "lib/a.ts": "// @stub\n" })).toHaveLength(1);
  });

  test("a listed file must exist once the milestone of its creator has ended", async () => {
    expect(await check(2, [C], {})).toEqual([]);
    expect(await check(3, [C], {})).toEqual(["lib/c.ts does not exist. T-004 creates it in M3."]);
  });

  test("milestones are compared as numbers", async () => {
    expect(await check(9, [C], { "lib/c.ts": stub("T-005") })).toEqual([]);
    expect(await check(10, [C], { "lib/c.ts": stub("T-005") })).toHaveLength(1);
  });

  test("a task that specs/tasks.md does not know fails", async () => {
    const unknown = { ...A, replacedBy: "T-999" };
    expect(await check(0, [unknown], { "lib/a.ts": stub("T-999") })).toEqual([
      "lib/a.ts: specs/tasks.md has no task T-999.",
    ]);
    expect(await check(0, [{ ...A, createdBy: "T-998" }], {})).toEqual([
      "lib/a.ts: specs/tasks.md has no task T-998.",
    ]);
  });

  test("tests and other files may name the marker", async () => {
    const files = { "lib/a.test.ts": stub("T-002"), "docs/a.md": "@stub T-002" };
    expect(await check(9, [], files)).toEqual([]);
  });
});

describe("the command", () => {
  const run = (...args: string[]) =>
    new Promise<{ code: unknown; stdout: string; stderr: string }>((resolve) => {
      execFile(process.execPath, [SCRIPT, ...args], (error, stdout, stderr) => {
        resolve({ code: error ? error.code : 0, stdout, stderr });
      });
    });

  test("ends with 1 and names each problem, or with 0", async () => {
    await write({ "tools/stubs/stubs.json": JSON.stringify([A]), "lib/a.ts": stub("T-002") });
    expect(await run("M2", root)).toMatchObject({
      code: 1,
      stderr: expect.stringContaining("lib/a.ts is still a stub.") as string,
    });
    expect(await run("M1", root)).toMatchObject({
      code: 0,
      stdout: "No stub is left over at the end of M1.\n",
    });
  });

  test("gives the same answers without a process", async () => {
    await write({ "tools/stubs/stubs.json": JSON.stringify([A]), "lib/a.ts": stub("T-002") });
    expect(runCheck(["M2", root])).toEqual({
      code: 1,
      text: "lib/a.ts is still a stub. T-002 replaces it in M2.",
    });
    expect(runCheck(["M1", root]).code).toBe(0);
  });

  test.each([[[]], [["2"]], [["M"]], [["M2x"]]])("refuses the arguments %j", (args) => {
    expect(runCheck(args)).toEqual({
      code: 2,
      text: "Usage: pnpm stubs:check M<number>, for example M2",
    });
  });
});

/** Stubs that a "Done when" of specs/tasks.md describes, but its table does not list. */
const OUTSIDE_THE_TABLE = [
  ["worker/handlers/tick.ts", "T-040", "T-047"],
  ["worker/handlers/installation-reconcile.ts", "T-040", "T-058"],
  ["worker/handlers/app-sync.ts", "T-040", "T-053"],
  ["worker/handlers/app-enrich.ts", "T-040", "T-088"],
  ["worker/handlers/star-backfill.ts", "T-040", "T-089"],
  ["worker/handlers/daily-snapshot.ts", "T-040", "T-088"],
  ["worker/handlers/maintenance.ts", "T-040", "T-114"],
  ["app/(owner)/settings/apps/page.tsx", "T-104", "T-105"],
];

/** `a/{b,c}.ts` gives `a/b.ts` and `a/c.ts`. */
function expand(path: string): string[] {
  const [, before, names, after] = /^(.*)\{(.*)\}(.*)$/.exec(path) ?? [];
  if (names === undefined) return [path];
  return names.split(",").map((name) => `${before ?? ""}${name}${after ?? ""}`);
}

describe("stubs.json", () => {
  test("lists every stub of the plan with the task that replaces it", async () => {
    const plan = await readFile(join(ROOT, "specs/tasks.md"), "utf8");
    const section = plan.split("**Stubs and slots.**")[1]?.split("## Task detail")[0] ?? "";
    const planned = [...section.matchAll(/^\| (T-\d+) \| (.*) \| ([^|]*) \|$/gm)].flatMap(
      ([, createdBy, files = "", last = ""]) => {
        const paths = [...files.matchAll(/`([^`]+)`/g)].flatMap(([, path = ""]) => expand(path));
        const tasks = last.match(/T-\d+/g) ?? [];
        return paths.map((path, i) => [path, createdBy, tasks.length === 1 ? tasks[0] : tasks[i]]);
      },
    );
    const list = JSON.parse(await readFile(join(ROOT, "tools/stubs/stubs.json"), "utf8")) as {
      file: string;
      createdBy: string;
      replacedBy: string;
    }[];

    expect(planned.length).toBeGreaterThan(50);
    expect(
      list.map(({ file, createdBy, replacedBy }) => [file, createdBy, replacedBy]).toSorted(),
    ).toEqual([...planned, ...OUTSIDE_THE_TABLE].toSorted());
  });

  test("the stubs that exist now are listed and marked", () => {
    expect(findProblems({ root: ROOT, milestone: -1 })).toEqual([]);
  });
});
