/**
 * `pnpm stubs:check M<number>`: finds the stubs that are left at the end of a milestone.
 *
 * A stub is a file of `stubs.json` that carries the tag `@stub T-<number>` in a comment, with the
 * task that replaces it. That task removes the tag. Milestones and states come from `specs/tasks.md`.
 * Exit code 0: nothing found. 1: problems, one line each. 2: wrong use.
 */
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join, relative } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const LIST = "tools/stubs/stubs.json";
const PLAN = "specs/tasks.md";
const USAGE = "Usage: pnpm stubs:check M<number>, for example M2";

/** Folders that hold code of the product. The files of the root folder count too. */
const FOLDERS = [
  "app",
  "components",
  "db",
  "features",
  "hooks",
  "i18n",
  "lib",
  "platform",
  "tools",
  "worker",
];
const CODE = /(?<!\.test)\.(?:ts|tsx|mjs)$/;
const OWN_FOLDER = "tools/stubs/";
const MARKER = /@stub\b(?:\s+(T-\d+))?/g;

/**
 * @typedef {{ file: string, createdBy: string, replacedBy: string }} Stub
 * @typedef {{ milestone: number, isDone: boolean }} Task
 */

/**
 * The last two columns of a row hold the group, such as `[P] M2.1`, and the state.
 *
 * @param {string} root
 * @returns {Map<string, Task>}
 */
function readTasks(root) {
  const rows = readFileSync(join(root, PLAN), "utf8").matchAll(
    /^\| (T-\d+) \|.*\| (?:\[P\] )?M(\d+)\.\d+ \| ([^|]+) \|$/gm,
  );
  return new Map(
    [...rows].map(([, id = "", milestone, state]) => [
      id,
      { milestone: Number(milestone), isDone: state === "done" },
    ]),
  );
}

/**
 * The task names in the markers of a file. A marker without a task gives an empty text.
 *
 * @param {string} path
 */
function readMarkers(path) {
  return [...readFileSync(path, "utf8").matchAll(MARKER)].map(([, task = ""]) => task);
}

/**
 * @param {string} root
 * @returns {string[]} Paths from the root folder.
 */
function codeFiles(root) {
  const inFolders = FOLDERS.filter((folder) => existsSync(join(root, folder))).flatMap((folder) =>
    readdirSync(join(root, folder), { recursive: true, withFileTypes: true })
      .filter((entry) => entry.isFile())
      .map((entry) => relative(root, join(entry.parentPath, entry.name))),
  );
  const inRoot = readdirSync(root, { withFileTypes: true })
    .filter((entry) => entry.isFile())
    .map((entry) => entry.name);
  return [...inFolders, ...inRoot]
    .filter((file) => CODE.test(file) && !file.startsWith(OWN_FOLDER))
    .toSorted();
}

/**
 * @param {Stub} stub
 * @param {{ root: string, milestone: number, tasks: Map<string, Task> }} context
 * @returns {string | undefined}
 */
function problemOf({ file, createdBy, replacedBy }, { root, milestone, tasks }) {
  const creator = tasks.get(createdBy);
  const replacer = tasks.get(replacedBy);
  if (!creator) return `${file}: ${PLAN} has no task ${createdBy}.`;
  if (!replacer) return `${file}: ${PLAN} has no task ${replacedBy}.`;

  if (!existsSync(join(root, file))) {
    if (creator.milestone > milestone) return undefined;
    return `${file} does not exist. ${createdBy} creates it in M${String(creator.milestone)}.`;
  }

  const markers = readMarkers(join(root, file));
  if (markers.some((task) => task !== replacedBy)) {
    return `${file} names another task than ${LIST}. Expected: @stub ${replacedBy}.`;
  }
  if (replacer.milestone > milestone) return undefined;
  if (markers.length > 0) {
    return `${file} is still a stub. ${replacedBy} replaces it in M${String(replacer.milestone)}.`;
  }
  if (!replacer.isDone) {
    return `${file} has no marker, but ${replacedBy}, which replaces it, is not done.`;
  }
  return undefined;
}

/**
 * @param {{ root: string, milestone: number }} options The milestone that has ended.
 * @returns {string[]} One sentence for each problem.
 */
export function findProblems({ root, milestone }) {
  /** @type {Stub[]} */
  const stubs = JSON.parse(readFileSync(join(root, LIST), "utf8"));
  const context = { root, milestone, tasks: readTasks(root) };
  const listed = new Set(stubs.map(({ file }) => file));

  const unlisted = codeFiles(root)
    .filter((file) => !listed.has(file) && readMarkers(join(root, file)).length > 0)
    .map((file) => `${file} is marked as a stub, but ${LIST} does not list it.`);
  return [
    ...stubs.map((stub) => problemOf(stub, context)).filter((text) => text !== undefined),
    ...unlisted,
  ];
}

/**
 * The command without its process.
 *
 * @param {string[]} args The milestone, and for tests another root folder.
 * @returns {{ code: number, text: string }}
 */
export function runCheck([name = "", root = fileURLToPath(new URL("../..", import.meta.url))]) {
  const [, milestone] = /^M(\d+)$/.exec(name) ?? [];
  if (milestone === undefined) return { code: 2, text: USAGE };

  const problems = findProblems({ root, milestone: Number(milestone) });
  if (problems.length > 0) return { code: 1, text: problems.join("\n") };
  return { code: 0, text: `No stub is left over at the end of ${name}.` };
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? "").href) {
  const { code, text } = runCheck(process.argv.slice(2));
  (code === 0 ? process.stdout : process.stderr).write(`${text}\n`);
  process.exitCode = code;
}
