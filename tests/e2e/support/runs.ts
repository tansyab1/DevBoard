import { mkdirSync, readdirSync, rmSync, statSync } from "node:fs";
import { fileURLToPath } from "node:url";

const RUN = "DEVBOARD_TEST_RUN";
const ROOT = fileURLToPath(new URL("../../../test-results/", import.meta.url));
const DAY_MS = 86_400_000;

/**
 * The folder for the files of this run, so that several runs can go on at once. The first process chooses
 * the name, and the processes that it starts get it with the environment.
 */
export function runFolder(): string {
  const run = (process.env[RUN] ??=
    `${new Date().toISOString().replace(/\W/g, "-")}${process.pid}`);
  return `${ROOT}${run}`;
}

/** Traces are large, so the files of a run go away after a day. */
export function removeOldRuns(): void {
  mkdirSync(ROOT, { recursive: true });
  for (const name of readdirSync(ROOT)) {
    const folder = `${ROOT}${name}`;
    const changed = statSync(folder, { throwIfNoEntry: false })?.mtimeMs ?? Date.now();
    if (Date.now() - changed > DAY_MS) rmSync(folder, { recursive: true, force: true });
  }
}
