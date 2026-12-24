/**
 * `pnpm coverage:critical`: every line and branch of the critical code is tested (constitution §3).
 *
 * `critical-paths.json` lists the code: a file, or a folder that ends with "/", with the task that
 * creates it. A path without files is reported while that task is open, and fails once it is done.
 * Exit code 0: all tested. 1: problems, one line each. 2: wrong use, or the check is not possible.
 */
import { readdirSync, statSync } from "node:fs";
import { join, relative } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

import { CoverageError, isMeasured, messageOf, readReport, readText } from "./lcov.mjs";

const LIST = "tools/coverage/critical-paths.json";
const PLAN = "specs/tasks.md";
const USAGE = "Usage: node tools/coverage/critical.mjs <lcov file>";

/** A comment that takes code out of the report, so that 100% would not mean the whole file. */
const SWITCHED_OFF = /\b(?:v8|c8|istanbul)\s+ignore\b/;

/** @typedef {{ path: string, task: string, reason: string }} CriticalPath */

/**
 * @param {unknown} entry
 * @returns {entry is CriticalPath}
 */
function isCriticalPath(entry) {
  if (typeof entry !== "object" || entry === null) return false;
  const { path, task, reason } = /** @type {Record<string, unknown>} */ (entry);
  return (
    typeof path === "string" &&
    /^[^/]/.test(path) &&
    !path.split("/").includes("..") &&
    typeof task === "string" &&
    typeof reason === "string" &&
    reason !== ""
  );
}

/**
 * @param {string} root
 * @returns {CriticalPath[]}
 */
function readList(root) {
  const text = readText(root, LIST);
  /** @type {unknown} */
  let list;
  try {
    list = JSON.parse(text);
  } catch (cause) {
    throw new CoverageError(`${LIST} cannot be read: ${messageOf(cause)}`, { cause });
  }
  if (!Array.isArray(list) || list.length === 0) throw new CoverageError(`${LIST} holds no paths.`);
  return list.map((/** @type {unknown} */ entry, index) => {
    if (isCriticalPath(entry)) return entry;
    throw new CoverageError(
      `Entry ${String(index + 1)} of ${LIST} needs a path inside the repository, a task and a reason.`,
    );
  });
}

/**
 * The state of each task: the last column of its row.
 *
 * @param {string} root
 * @returns {Map<string, string>}
 */
function readStates(root) {
  const rows = readText(root, PLAN).matchAll(
    /^\| (T-\d+) \|.*\| (?:\[P\] )?M\d+\.\d+ \| ([^|]+) \|$/gm,
  );
  return new Map([...rows].map(([, id = "", state = ""]) => [id, state.trim()]));
}

/**
 * The files of a critical path that coverage measures.
 *
 * @param {string} root
 * @param {string} path
 * @returns {string[]} Paths from the root folder.
 */
function filesOf(root, path) {
  const target = join(root, path);
  const stats = statSync(target, { throwIfNoEntry: false });
  if (!stats) return [];
  if (!stats.isDirectory()) return [path].filter(isMeasured);
  return readdirSync(target, { recursive: true, withFileTypes: true })
    .filter((entry) => !entry.isDirectory())
    .map((entry) => relative(root, join(entry.parentPath, entry.name)))
    .filter(isMeasured);
}

/**
 * @param {import("./lcov.mjs").Point[]} points
 */
const untestedLines = (points) =>
  [...new Set(points.filter(({ isCovered }) => !isCovered).map(({ line }) => line))].join(", ");

/**
 * @param {string} root
 * @param {string} file
 * @param {import("./lcov.mjs").Report} report
 * @returns {string[]} One sentence for each problem.
 */
function problemsOf(root, file, report) {
  const coverage = report.get(file);
  if (!coverage) return [`${file} is not in the report. Run pnpm test:coverage again.`];

  const problems = SWITCHED_OFF.test(readText(root, file))
    ? [`${file} switches coverage off in a comment. Critical code must not do that.`]
    : [];
  for (const [kind, points, label] of /** @type {const} */ ([
    ["lines", coverage.lines, "Not tested"],
    ["branches", coverage.branches, "Not tested, by line"],
  ])) {
    const tested = points.filter(({ isCovered }) => isCovered).length;
    if (tested === points.length) continue;
    problems.push(
      `${file}: ${String(tested)} of ${String(points.length)} ${kind} are tested. ${label}: ${untestedLines(points)}.`,
    );
  }
  return problems;
}

/**
 * @param {string} root
 * @param {string[]} args
 */
function checkCritical(root, args) {
  const [path, ...others] = args;
  if (!path || path.startsWith("-") || others.length > 0) throw new CoverageError(USAGE);
  const report = readReport(root, path);
  const states = readStates(root);

  const entries = readList(root).map((entry) => {
    const state = states.get(entry.task);
    if (state === undefined) {
      throw new CoverageError(`${entry.path}: ${PLAN} has no task ${entry.task}.`);
    }
    return { ...entry, state, files: filesOf(root, entry.path) };
  });
  const files = [...new Set(entries.flatMap((entry) => entry.files))].toSorted();
  const empty = entries.filter((entry) => entry.files.length === 0);

  const pending = empty
    .filter(({ state }) => state !== "done")
    .map((entry) => `${entry.path} has no file yet. ${entry.task} creates it (${entry.state}).`);
  const problems = [
    ...empty
      .filter(({ state }) => state === "done")
      .map((entry) => `${entry.path} has no file, but ${entry.task} is done.`),
    ...files.flatMap((file) => problemsOf(root, file, report)),
  ];
  const summary =
    problems.length === 0
      ? `Every line and branch of the critical code is tested. Files: ${String(files.length)}.`
      : `Problems in the critical code: ${String(problems.length)}. Files: ${String(files.length)}.`;
  return {
    code: problems.length === 0 ? 0 : 1,
    text: [...pending, ...problems, summary].join("\n"),
  };
}

/**
 * The command without its process.
 *
 * @param {string[]} args
 * @param {string} [root]
 * @returns {{ code: number, text: string }}
 */
export function runCritical(args, root = fileURLToPath(new URL("../..", import.meta.url))) {
  try {
    return checkCritical(root, args);
  } catch (error) {
    if (error instanceof CoverageError) return { code: 2, text: error.message };
    throw error;
  }
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? "").href) {
  const { code, text } = runCritical(process.argv.slice(2));
  (code === 0 ? process.stdout : process.stderr).write(`${text}\n`);
  process.exitCode = code;
}
