import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { afterAll, beforeAll, expect, test } from "vitest";

const ROOT = resolve(import.meta.dirname, "../..");
const BUILD_TIMEOUT = 60_000;
let folder: string;

beforeAll(() => {
  folder = mkdtempSync(join(tmpdir(), "devboard-markdown-build-"));
  mkdirSync(join(folder, "worker"));
  symlinkSync(join(ROOT, "node_modules"), join(folder, "node_modules"));
  writeFileSync(join(folder, "package.json"), '{ "type": "module" }');
});
afterAll(() => rmSync(folder, { recursive: true, force: true }));

test(
  "the command of build:worker keeps the file of the parse process, and a bundle finds it",
  () => {
    const { scripts } = JSON.parse(readFileSync(join(ROOT, "package.json"), "utf8")) as {
      scripts: Record<string, string>;
    };
    const entry = join(folder, "worker/main.ts");
    writeFileSync(
      entry,
      `import { renderMarkdown } from ${JSON.stringify(join(ROOT, "platform/markdown/index.ts"))};
     const file = { owner: "octo", repo: "app", ref: "main", path: "README.md" };
     process.stdout.write(JSON.stringify(await renderMarkdown("*hi*", file)));`,
    );
    const command = String(scripts["build:worker"])
      .replace("worker/main.ts", entry)
      .replace("--outdir=dist/worker", `--outdir=${join(folder, "dist/worker")}`);
    expect(command).toContain(entry);
    execFileSync("sh", ["-c", `PATH="$PWD/node_modules/.bin:$PATH" ${command}`], {
      cwd: ROOT,
      stdio: "pipe",
    });

    // From another folder, as nothing may depend on the current one.
    const main = join(folder, "dist/worker/main.js");
    const output = execFileSync(process.execPath, ["--conditions=react-server", main], {
      cwd: tmpdir(),
      encoding: "utf8",
    });
    expect(JSON.parse(output)).toEqual({ ok: true, html: "<p><em>hi</em></p>" });
  },
  BUILD_TIMEOUT,
);
