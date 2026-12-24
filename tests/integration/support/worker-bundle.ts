import { execFile } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync } from "node:fs";
import { join, resolve } from "node:path";
import { promisify } from "node:util";
import { afterAll, beforeAll } from "vitest";

const ROOT = resolve(import.meta.dirname, "../../..");

/** Runs `pnpm build:worker` once for this file, into a folder of its own inside the repository. */
export function setupBundle(): () => string {
  let folder: string | undefined;
  beforeAll(async () => {
    mkdirSync(join(ROOT, "dist"), { recursive: true });
    folder = mkdtempSync(join(ROOT, "dist/worker-test-"));
    // The last `--outdir` counts.
    await promisify(execFile)("pnpm", ["build:worker", `--outdir=${folder}`], { cwd: ROOT });
  });
  afterAll(() => {
    if (folder) rmSync(folder, { recursive: true });
  });
  return () => {
    if (!folder) throw new Error("The bundle exists only inside tests of this file.");
    return folder;
  };
}
