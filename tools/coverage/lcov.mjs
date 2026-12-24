/**
 * Reads `coverage/lcov.info` for the coverage checks. A report that is damaged is an error, because
 * a lost record looks the same as code without branches.
 */
import { readFileSync } from "node:fs";
import { matchesGlob, relative, resolve } from "node:path";

/** The files that `pnpm test:coverage` measures. The same values as in `vitest.config.ts`. */
export const MEASURED = [
  "{app,components,db,features,hooks,i18n,lib,platform,tools,worker}/**/*.{ts,tsx,mjs}",
  "*.ts",
];
export const NOT_MEASURED = ["**/*.test.{ts,tsx}", "**/*.gen.ts", "**/*.d.ts", "*.config.ts"];

/** The check is not possible: wrong use, or input that cannot be trusted. */
export class CoverageError extends Error {}

/**
 * @typedef {{ line: number, isCovered: boolean }} Point
 * @typedef {{ lines: Point[], branches: Point[] }} FileCoverage
 * @typedef {Map<string, FileCoverage>} Report Keys are paths from the root folder.
 */

const LINE = /^DA:(\d+),(\d+)$/;
/** The count is "-" if the code around the branch never ran. */
const BRANCH = /^BRDA:(\d+),[^,]+,[^,]+,(\d+|-)$/;
const TOTAL = /^(LF|LH|BRF|BRH):(\d+)$/;
/** Records that the checks do not need: test name and functions. */
const UNUSED = /^(?:TN|FN|FNDA|FNF|FNH):/;

/** @param {string} file */
export function isMeasured(file) {
  return (
    MEASURED.some((glob) => matchesGlob(file, glob)) &&
    !NOT_MEASURED.some((glob) => matchesGlob(file, glob))
  );
}

/**
 * @param {string} root
 * @param {string} path A path from the root folder.
 */
export function readText(root, path) {
  try {
    return readFileSync(resolve(root, path), "utf8");
  } catch (cause) {
    throw new CoverageError(`${path} cannot be read: ${messageOf(cause)}`, { cause });
  }
}

/** @param {unknown} error */
export function messageOf(error) {
  return error instanceof Error ? error.message : String(error);
}

/**
 * @param {string} file
 * @param {FileCoverage} coverage
 * @param {Map<string, number>} totals The totals that the report itself gives.
 */
function verifyTotals(file, { lines, branches }, totals) {
  const counted = {
    LF: lines.length,
    LH: lines.filter(({ isCovered }) => isCovered).length,
    BRF: branches.length,
    BRH: branches.filter(({ isCovered }) => isCovered).length,
  };
  for (const [name, count] of Object.entries(counted)) {
    if (totals.get(name) === count) continue;
    throw new CoverageError(
      `The report is damaged: ${name} of ${file} does not match its records.`,
    );
  }
}

/**
 * @param {string} text
 * @param {string} root
 * @returns {Report}
 */
function parse(text, root) {
  /** @type {Report} */
  const report = new Map();
  /** @type {{ file: string, coverage: FileCoverage, totals: Map<string, number> } | undefined} */
  let open;

  for (const [index, line] of text.split(/\r?\n/).entries()) {
    if (line.trim() === "" || UNUSED.test(line)) continue;
    const damaged = () =>
      new CoverageError(`The report is damaged at line ${String(index + 1)}: ${line}`);

    if (line.startsWith("SF:")) {
      if (open) throw damaged();
      const file = relative(root, resolve(root, line.slice("SF:".length)));
      if (report.has(file)) throw new CoverageError(`The report holds ${file} twice.`);
      open = { file, coverage: { lines: [], branches: [] }, totals: new Map() };
      continue;
    }
    if (!open) throw damaged();

    if (line === "end_of_record") {
      verifyTotals(open.file, open.coverage, open.totals);
      report.set(open.file, open.coverage);
      open = undefined;
      continue;
    }
    const [, total, count] = TOTAL.exec(line) ?? [];
    if (total) {
      open.totals.set(total, Number(count));
      continue;
    }
    const point = LINE.exec(line);
    const [, number, hits] = point ?? BRANCH.exec(line) ?? [];
    if (!number) throw damaged();
    const list = point ? open.coverage.lines : open.coverage.branches;
    list.push({ line: Number(number), isCovered: hits !== "-" && Number(hits) > 0 });
  }

  if (open) throw new CoverageError(`The report is damaged: it ends inside ${open.file}.`);
  return report;
}

/**
 * @param {string} root
 * @param {string} path The report, as a path from the root folder.
 * @returns {Report}
 */
export function readReport(root, path) {
  let text;
  try {
    text = readText(root, path);
  } catch (cause) {
    throw new CoverageError(`${messageOf(cause)}. Run pnpm test:coverage first.`, { cause });
  }
  const report = parse(text, root);
  if (report.size === 0) throw new CoverageError(`${path} has no files.`);
  return report;
}
