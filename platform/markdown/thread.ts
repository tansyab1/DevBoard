import { spawn, type ChildProcess } from "node:child_process";
import { existsSync, realpathSync } from "node:fs";
import { fileURLToPath } from "node:url";
import type { SanitisedHtml } from "@/lib/sanitised-html";
import type { RepositoryFile } from "./links";
import type { ChildInput } from "./render.worker";
import type { MarkdownResult, MarkdownWarning } from "./result";

const SECOND_MS = 1_000;
/**
 * ADR-0006 and NR-010: 5 seconds for each parse, from the start of its process, and a limit for its
 * heap. Memory outside the heap does not count, and only a limit of the container can catch that.
 */
export const LIMITS = { timeMs: 5 * SECOND_MS, memoryMb: 512 };
interface Limits {
  readonly timeMs: number;
  readonly memoryMb: number;
  /** Of the job that wants the document. */
  readonly signal?: AbortSignal | undefined;
}

const MB = 1_024 * 1_024;
/** A small source can repeat one long address many times. No document of 1 MB needs more than this. */
export const MAX_HTML_BYTES = 5 * MB;
/** JSON needs up to six bytes for each byte of the HTML. The rest of the answer fits in 1 MB. */
export const MAX_ANSWER_BYTES = 6 * MAX_HTML_BYTES + MB;

/** The memory management of V8 uses other processors beside the one of the parse. */
const PROCESSORS = 4;
/**
 * The system ends a child that has used this much processor time, also when nobody is left to end it.
 * In the container the end of the worker does that at once, because the worker is process 1.
 */
export const processSeconds = (timeMs: number) => Math.ceil((PROCESSORS * timeMs) / SECOND_MS);
/** Sets that bound and then becomes Node, with the same process number. `env -i` drops what sh adds. */
const BOUNDED = 'ulimit -t "$1" && shift && exec env -i "$@"';

/** Node's permission model. `render.worker.ts` looks for it too. */
export const PERMISSION = "--permission";

interface ChildFile {
  readonly url: URL;
  readonly execArgv: string[];
}

/**
 * `pnpm build:worker` puts every `*.worker.ts` beside `main.js`. In development and in tests the
 * source runs, and the child does not inherit the loader for TypeScript.
 *
 * The built child may read what it loads, and nothing else: no write, no other file, no process, no
 * thread and no addon. So the environment of this process and its secrets are out of reach. The network
 * and signals to this process are not. Node does not call this a protection against malicious code. In
 * development it is off, because the loader needs more.
 */
export function childFile(moduleUrl: string): ChildFile {
  if (moduleUrl.endsWith(".ts")) {
    return { url: new URL("./render.worker.ts", moduleUrl), execArgv: ["--import", "tsx"] };
  }
  const path = (relative: string) => fileURLToPath(new URL(relative, moduleUrl));
  const packages = path("../../node_modules");
  // Where the folder is a link, Node reads through both names.
  const folders = new Set([packages, existsSync(packages) ? realpathSync(packages) : packages]);
  const loaded = [
    path("./*"),
    ...[...folders].map((folder) => `${folder}/*`),
    path("../../package.json"),
  ];
  return {
    url: new URL("./render.worker.js", moduleUrl),
    execArgv: [PERMISSION, ...loaded.map((file) => `--allow-fs-read=${file}`)],
  };
}

const CODES: readonly unknown[] = [
  "too_large",
  "too_slow",
  "failed",
] satisfies readonly MarkdownWarning[];
const FAILED = { ok: false, code: "failed" } as const satisfies MarkdownResult;

/**
 * The child is not trusted more than the file that it read, so its answer has one of the two known
 * shapes or counts as a failure. This cannot tell whether the HTML is sanitised.
 */
function toResult(text: string): MarkdownResult {
  let answer: unknown;
  try {
    answer = JSON.parse(text);
  } catch {
    // The error is dropped on purpose, here and below: its text could quote the source.
    return FAILED;
  }
  if (typeof answer === "object" && answer !== null) {
    const { ok, html, code } = answer as Record<string, unknown>;
    if (ok === true && typeof html === "string" && Buffer.byteLength(html) <= MAX_HTML_BYTES) {
      return { ok, html: html as SanitisedHtml };
    }
    if (ok === false && CODES.includes(code)) return { ok, code: code as MarkdownWarning };
  }
  return FAILED;
}

/** `undefined` when the system gives no process, for example because it has no memory for one. */
function start({ url, execArgv }: ChildFile, { timeMs, memoryMb }: Limits) {
  const node = [
    process.execPath,
    `--max-old-space-size=${memoryMb}`,
    ...execArgv,
    fileURLToPath(url),
  ];
  const isWatched = !execArgv.includes(PERMISSION);
  try {
    const child = spawn("/bin/sh", ["-c", BOUNDED, "sh", String(processSeconds(timeMs)), ...node], {
      // The parser needs none, and those of this process hold secrets. The cast is for the types of
      // Next.js, which ask for NODE_ENV everywhere.
      env: {} as NodeJS.ProcessEnv,
      // Its errors are not read, because they could quote the source. The last one is a pipe that
      // only closes when this process ends, which `render.worker.ts` waits for in development.
      stdio: ["pipe", "pipe", "ignore", ...(isWatched ? (["pipe"] as const) : [])],
      // A group of its own, so that Ctrl+C in a terminal does not turn a good file into a failure.
      detached: true,
    });
    child.on("error", () => {});
    return child.pid === undefined ? undefined : child;
  } catch {
    return undefined;
  }
}

/** Gives the answer of a child that ended well. Anything else is a failure. */
function answerOf(child: ChildProcess): Promise<MarkdownResult> {
  const { promise, resolve } = Promise.withResolvers<MarkdownResult>();
  const parts: Buffer[] = [];
  let size = 0;
  child.stdout?.on("data", (part: Buffer) => {
    size += part.length;
    if (size > MAX_ANSWER_BYTES) resolve(FAILED);
    else parts.push(part);
  });
  child.once("close", (code) => {
    resolve(code === 0 ? toResult(Buffer.concat(parts).toString()) : FAILED);
  });
  return promise;
}

/**
 * One process for one document, so nothing of a hostile file is left for the next one, and no file can
 * end this process. V8 ends a whole process when one large array reaches the heap limit, as the
 * parser's list of events does. A thread would take the worker with it.
 *
 * The process has ended when the result is there, so two of them never use memory at the same time.
 * It rejects only when the signal ends it, with the reason of the signal.
 */
export async function renderInProcess(
  markdown: string,
  file: RepositoryFile,
  limits: Limits = LIMITS,
  program = childFile(import.meta.url),
): Promise<MarkdownResult> {
  const { signal } = limits;
  signal?.throwIfAborted();
  const { promise: tooSlow, resolve, reject } = Promise.withResolvers<MarkdownResult>();
  const timer = setTimeout(() => resolve({ ok: false, code: "too_slow" }), limits.timeMs);
  const child = start(program, limits);
  if (!child) {
    clearTimeout(timer);
    return { ...FAILED, isUntried: true };
  }
  const ended = new Promise((done) => child.once("exit", done));
  // A child that ends early breaks its pipes. How it ended decides, not the pipe.
  for (const stream of child.stdio) stream?.on("error", () => {});
  const input: ChildInput = { markdown, file };
  child.stdin?.end(JSON.stringify(input));
  const leave = () => reject(signal?.reason);
  signal?.addEventListener("abort", leave, { once: true });
  try {
    return await Promise.race([answerOf(child), tooSlow]);
  } finally {
    clearTimeout(timer);
    signal?.removeEventListener("abort", leave);
    // No process can ignore this signal. For one that has ended it does nothing.
    child.kill("SIGKILL");
    for (const stream of child.stdio) stream?.destroy();
    await ended;
  }
}
