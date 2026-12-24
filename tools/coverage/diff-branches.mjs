/**
 * `pnpm coverage:branches`: the share of tested branches in the changed lines.
 *
 * The changes are those since the branch left the base, with the changes that are not committed. A
 * branch belongs to the line that the report gives: the line on which its `if`, `?:` or `??` starts.
 * Exit code 0: enough branches are tested. 1: not enough. 2: wrong use, or the check is not possible.
 */
import { execFileSync } from "node:child_process";
import { fileURLToPath, pathToFileURL } from "node:url";
import { parseArgs } from "node:util";

import { CoverageError, isMeasured, messageOf, readReport, readText } from "./lcov.mjs";

const USAGE =
  "Usage: node tools/coverage/diff-branches.mjs <lcov file> --base <git ref> --min <0 to 100>";

/** Options against the settings and attributes of git that change the output of `git diff`. */
const PLAIN_DIFF = [
  "--unified=0",
  "--inter-hunk-context=0",
  "--no-color",
  "--no-ext-diff",
  "--no-textconv",
  "--no-relative",
  "--text",
  "--find-renames",
  "--diff-filter=d",
  "--src-prefix=a/",
  "--dst-prefix=b/",
];
/**
 * Folders without own code. `.gitignore` is not used: a rule that matches source files by accident,
 * such as `coverage/` for `tools/coverage/`, would hide them.
 */
const FOREIGN = ["--exclude=node_modules/", "--exclude=/.next/", "--exclude=/.claude/"];
const NEW_FILE = "+++ ";
const HUNK = /^@@ -\d+(?:,(\d+))? \+(\d+)(?:,(\d+))? @@/;

/** @typedef {Map<string, Set<number>>} ChangedLines */

/**
 * @param {string} root
 * @param {string[]} args
 */
function git(root, args) {
  try {
    return execFileSync("git", ["-c", "core.quotePath=false", ...args], {
      cwd: root,
      encoding: "utf8",
      maxBuffer: Infinity,
      stdio: ["ignore", "pipe", "pipe"],
    });
  } catch (cause) {
    throw new CoverageError(`git ${args[0] ?? ""} failed: ${messageOf(cause)}`, { cause });
  }
}

/**
 * The commit at which the work left the base.
 *
 * @param {string} root
 * @param {string} base
 */
function branchPoint(root, base) {
  if (git(root, ["rev-parse", "--is-shallow-repository"]).trim() !== "false") {
    throw new CoverageError("This is a shallow clone. Fetch the whole history (fetch-depth: 0).");
  }
  let commit;
  try {
    const name = `${base}^{commit}`;
    commit = git(root, ["rev-parse", "--verify", "--quiet", "--end-of-options", name]).trim();
  } catch (cause) {
    throw new CoverageError(`The base ${base} is not known. Fetch it first.`, { cause });
  }
  try {
    return git(root, ["merge-base", commit, "HEAD"]).trim();
  } catch (cause) {
    throw new CoverageError(`HEAD and the base ${base} have no common commit.`, { cause });
  }
}

/** @param {string} header The line `+++ b/<path>`. Git ends a path with a space in it with a tab. */
function pathOf(header) {
  const path = header.slice(NEW_FILE.length).replace(/\t$/, "");
  if (path.startsWith("b/")) return path.slice("b/".length);
  throw new CoverageError(`The file name ${path} in the output of git cannot be read.`);
}

/**
 * @param {number} start
 * @param {number} count
 */
const numbersFrom = (start, count) => Array.from({ length: count }, (_, index) => start + index);

/**
 * @param {string} diff
 * @returns {ChangedLines}
 */
function parseDiff(diff) {
  /** @type {ChangedLines} */
  const changed = new Map();
  let file = "";
  const lines = diff.split("\n");
  for (let index = 0; index < lines.length; index += 1) {
    const line = lines[index] ?? "";
    if (line.startsWith(NEW_FILE)) file = pathOf(line);
    const hunk = HUNK.exec(line);
    if (!hunk) continue;

    const [, removed = "1", start, added = "1"] = hunk;
    const numbers = numbersFrom(Number(start), Number(added));
    changed.set(file, new Set([...(changed.get(file) ?? []), ...numbers]));
    // The content can look like a header, so it is skipped and not read.
    index += Number(removed) + Number(added);
  }
  return changed;
}

/**
 * The changed lines of the files that coverage measures.
 *
 * @param {string} root
 * @param {string} base
 * @returns {ChangedLines}
 */
function changedLines(root, base) {
  const tracked = parseDiff(git(root, ["diff", ...PLAIN_DIFF, branchPoint(root, base)]));
  const untracked = git(root, ["ls-files", "--others", "-z", ...FOREIGN])
    .split("\0")
    .filter((file) => isMeasured(file))
    .map((file) => {
      const count = readText(root, file).split("\n").length;
      return /** @type {const} */ ([file, new Set(numbersFrom(1, count))]);
    });
  return new Map(
    [...tracked, ...untracked].filter(([file, lines]) => isMeasured(file) && lines.size > 0),
  );
}

/**
 * @param {string} file
 * @param {import("./lcov.mjs").Point[]} branches
 */
function describeUntested(file, branches) {
  return [...Map.groupBy(branches, ({ line }) => line)]
    .map(([line, group]) => ({
      line,
      total: group.length,
      untested: group.filter(({ isCovered }) => !isCovered).length,
    }))
    .filter(({ untested }) => untested > 0)
    .map(
      ({ line, total, untested }) =>
        `${file}:${String(line)}: ${String(untested)} of ${String(total)} branches ${untested === 1 ? "is" : "are"} not tested`,
    );
}

/** @param {string[]} args */
function readOptions(args) {
  let options;
  try {
    options = parseArgs({
      args,
      allowPositionals: true,
      options: { base: { type: "string" }, min: { type: "string" } },
    });
  } catch (cause) {
    throw new CoverageError(`${messageOf(cause)}\n${USAGE}`, { cause });
  }
  const [path, ...others] = options.positionals;
  const { base, min = "" } = options.values;
  const isPercentage = /^\d+(?:\.\d+)?$/.test(min) && Number(min) <= 100;
  if (!path || others.length > 0 || !base || !isPercentage) throw new CoverageError(USAGE);
  return { path, base, min: Number(min) };
}

/**
 * @param {string} root
 * @param {string[]} args
 */
function compare(root, args) {
  const { path, base, min } = readOptions(args);
  const report = readReport(root, path);
  const changed = [...changedLines(root, base)];

  const missing = changed.filter(([file]) => !report.has(file));
  if (missing.length > 0) {
    const text = missing.map(
      ([file]) => `${file} is not in the report. Run pnpm test:coverage again.`,
    );
    return { code: 1, text: text.join("\n") };
  }

  const files = changed.map(([file, lines]) => ({
    file,
    branches: (report.get(file)?.branches ?? []).filter(({ line }) => lines.has(line)),
  }));
  const branches = files.flatMap((entry) => entry.branches);
  const total = branches.length;
  if (total === 0) {
    const text = `The changed lines have no branches. Changed files that coverage measures: ${String(files.length)}.`;
    return { code: 0, text };
  }

  const tested = branches.filter(({ isCovered }) => isCovered).length;
  // Rounded down, so that a value below the minimum never reads as the minimum.
  const share = (Math.floor((tested * 10_000) / total) / 100).toFixed(2);
  const summary = `Tested branches of the changed lines: ${share}% (${String(tested)} of ${String(total)}). Minimum: ${String(min)}%.`;
  return {
    code: tested * 100 >= min * total ? 0 : 1,
    text: [...files.flatMap((entry) => describeUntested(entry.file, entry.branches)), summary].join(
      "\n",
    ),
  };
}

/**
 * The command without its process.
 *
 * @param {string[]} args
 * @param {string} [root]
 * @returns {{ code: number, text: string }}
 */
export function runDiffBranches(args, root = fileURLToPath(new URL("../..", import.meta.url))) {
  try {
    return compare(root, args);
  } catch (error) {
    if (error instanceof CoverageError) return { code: 2, text: error.message };
    throw error;
  }
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? "").href) {
  const { code, text } = runDiffBranches(process.argv.slice(2));
  (code === 0 ? process.stdout : process.stderr).write(`${text}\n`);
  process.exitCode = code;
}
