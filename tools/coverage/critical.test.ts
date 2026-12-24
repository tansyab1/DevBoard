import { execFile } from "node:child_process";
import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { afterEach, beforeEach, describe, expect, test } from "vitest";

import { runCritical } from "./critical.mjs";

const ROOT = join(import.meta.dirname, "..", "..");
const SCRIPT = join(import.meta.dirname, "critical.mjs");
const LIST = "tools/coverage/critical-paths.json";

const TASKS = `| ID | Task | Req | Depends on | Files / area | Size | Parallel | Status |
|---|---|---|---|---|---|---|---|
| T-001 | Is done | NR-021 | — | \`lib/a.ts\` | S | M0.1 | done |
| T-002 | Is not done | NR-021 | T-001 | \`lib/b/\` | S | [P] M2.1 | todo |
| T-003 | Is blocked | NR-021 | T-001 | \`lib/c.ts\` | S | [P] M2.1 | blocked (RF-1) |
`;
const A = { path: "lib/a.ts", task: "T-001", reason: "Permissions" };
const B = { path: "lib/b/", task: "T-002", reason: "Deletion" };

let root: string;

beforeEach(async () => {
  root = await mkdtemp(join(tmpdir(), "critical-"));
  await write({ "specs/tasks.md": TASKS, "lib/a.ts": "a();\n" });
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

/** A file with 100 lines and 100 branches, of which the first ones are not covered. */
function record(file: string, { lines = 0, branches = 0 } = {}) {
  const numbers = Array.from({ length: 100 }, (_, index) => index);
  return [
    `SF:${file}`,
    ...numbers.map((n) => `DA:${String(n + 1)},${n < lines ? "0" : "1"}`),
    "LF:100",
    `LH:${String(100 - lines)}`,
    ...numbers.map((n) => `BRDA:${String(n + 1)},${String(n)},0,${n < branches ? "0" : "1"}`),
    "BRF:100",
    `BRH:${String(100 - branches)}`,
    "end_of_record\n",
  ].join("\n");
}

async function check(list: unknown, report: string) {
  await write({ [LIST]: JSON.stringify(list), "lcov.info": report });
  return runCritical(["lcov.info"], root);
}

describe("the coverage of critical code", () => {
  test("a critical file with 100% passes", async () => {
    expect(await check([A], record("lib/a.ts"))).toEqual({
      code: 0,
      text: "Every line and branch of the critical code is tested. Files: 1.",
    });
  });

  test("a critical file with 99% fails", async () => {
    const lines = await check([A], record("lib/a.ts", { lines: 1 }));
    expect(lines.code).toBe(1);
    expect(lines.text).toContain("lib/a.ts: 99 of 100 lines are tested. Not tested: 1.");

    const branches = await check([A], record("lib/a.ts", { branches: 1 }));
    expect(branches.code).toBe(1);
    expect(branches.text).toContain(
      "lib/a.ts: 99 of 100 branches are tested. Not tested, by line: 1.",
    );
  });

  test("a file outside the critical paths does not count", async () => {
    const report = record("lib/a.ts") + record("lib/z.ts", { lines: 50 });
    expect(await check([A], report)).toMatchObject({ code: 0 });
  });

  test("a folder holds every source file in it, at any depth", async () => {
    await write({ "lib/b/one.ts": "", "lib/b/[id]/two.tsx": "", "lib/b/two.test.ts": "" });
    const report = record("lib/b/one.ts") + record("lib/b/[id]/two.tsx", { lines: 2 });
    const { code, text } = await check([B], report);
    expect(code).toBe(1);
    expect(text).toContain("lib/b/[id]/two.tsx: 98 of 100 lines are tested. Not tested: 1, 2.");
    expect(text).not.toContain("test.ts");
  });

  test("a critical file that the report does not hold fails", async () => {
    const { code, text } = await check([A], record("lib/z.ts"));
    expect(code).toBe(1);
    expect(text).toContain("lib/a.ts is not in the report");
  });

  test("a critical file that switches coverage off in a comment fails", async () => {
    await write({ "lib/a.ts": "/* v8 ignore next */\na();\n" });
    const { code, text } = await check([A], record("lib/a.ts"));
    expect(code).toBe(1);
    expect(text).toContain("lib/a.ts switches coverage off in a comment");
  });

  test("a critical path that matches no file is listed, and fails once its task is done", async () => {
    const report = record("lib/a.ts");
    const open = await check([A, B, { ...B, path: "lib/c.ts", task: "T-003" }], report);
    expect(open.code).toBe(0);
    expect(open.text).toContain("lib/b/ has no file yet. T-002 creates it (todo).");
    expect(open.text).toContain("lib/c.ts has no file yet. T-003 creates it (blocked (RF-1)).");

    const done = await check([A, { ...B, task: "T-001" }], report);
    expect(done.code).toBe(1);
    expect(done.text).toContain("lib/b/ has no file, but T-001 is done.");
  });

  test("a folder that holds only tests has no file", async () => {
    await write({ "lib/b/one.test.ts": "" });
    const { text } = await check([A, B], record("lib/a.ts"));
    expect(text).toContain("lib/b/ has no file yet");
  });
});

describe("a check that is not possible", () => {
  test("a missing report fails", async () => {
    await write({ [LIST]: JSON.stringify([A]) });
    const { code, text } = runCritical(["none.info"], root);
    expect(code).toBe(2);
    expect(text).toContain("none.info cannot be read");
  });

  test.each([
    ["an empty list", [], "holds no paths"],
    ["no list", { path: "lib/a.ts" }, "holds no paths"],
    ["an entry without a task", [{ path: "lib/a.ts", reason: "x" }], "Entry 1"],
    ["an entry without a reason", [A, { ...A, reason: "" }], "Entry 2"],
    ["an entry that is null", [null], "Entry 1"],
    ["a path out of the repository", [{ ...A, path: "../a.ts" }], "Entry 1"],
    ["a task that the plan does not have", [{ ...A, task: "T-999" }], "has no task T-999"],
  ])("%s fails", async (_name, list, message) => {
    const { code, text } = await check(list, record("lib/a.ts"));
    expect(code).toBe(2);
    expect(text).toContain(message);
  });

  test("a list that is not JSON fails", async () => {
    await write({ [LIST]: "[", "lcov.info": record("lib/a.ts") });
    const { code, text } = runCritical(["lcov.info"], root);
    expect(code).toBe(2);
    expect(text).toContain(`${LIST} cannot be read`);
  });

  test("a missing plan fails", async () => {
    await rm(join(root, "specs/tasks.md"));
    const { code, text } = await check([A], record("lib/a.ts"));
    expect(code).toBe(2);
    expect(text).toContain("specs/tasks.md cannot be read");
  });

  test.each([[[]], [["a", "b"]], [["a", "--force"]]])("%j shows the usage", (args) => {
    const { code, text } = runCritical(args, root);
    expect(code).toBe(2);
    expect(text).toContain("Usage: ");
  });

  test("the command ends with a code that is not 0", async () => {
    const code = await new Promise((resolve) => {
      execFile(process.execPath, [SCRIPT, "none.info"], (error) => {
        resolve(error?.code);
      });
    });
    expect(code).toBe(2);
  });
});

describe("the list of this repository", () => {
  test.each([
    "platform/config/",
    "platform/logging/",
    "platform/db/address.ts",
    "platform/db/instance-lock.ts",
    "platform/http/csrf.ts",
    "platform/http/outbound.ts",
    "platform/http/rate-limit.ts",
    "platform/markdown/",
    "platform/seal/",
    "features/auth/application/require-owner.ts",
    "features/portfolio/application/purge.ts",
    "features/settings/application/delete-all.ts",
    "features/sync/application/webhooks.ts",
    "proxy.ts",
  ])("holds %s", async (path) => {
    const list = JSON.parse(await readFile(join(ROOT, LIST), "utf8")) as (typeof A)[];
    expect(list.map((entry) => entry.path)).toContain(path);
  });

  test("names each path once", async () => {
    const list = JSON.parse(await readFile(join(ROOT, LIST), "utf8")) as (typeof A)[];
    const paths = list.map(({ path }) => path);
    expect(new Set(paths).size).toBe(paths.length);
  });
});
