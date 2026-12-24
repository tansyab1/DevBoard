import { Worker } from "node:worker_threads";
import type { SanitisedHtml } from "@/lib/sanitised-html";
import type { RepositoryFile } from "./links";
import type { ThreadInput } from "./render.worker";
import type { MarkdownResult, MarkdownWarning } from "./result";

const SECOND_MS = 1_000;
/** ADR-0006 and NR-010: 5 seconds for each parse, from the start of its thread, and a memory cap. */
export const LIMITS = { timeMs: 5 * SECOND_MS, memoryMb: 512 };

const MB = 1_024 * 1_024;
/**
 * Node's own limit is not safe as the memory cap: when one large array reaches it, as the parser's
 * list of events does, V8 ends the whole process and not only the thread. So this process watches the
 * heap of the thread, and Node's limit stays far above what the parser can fill in 5 seconds.
 *
 * Neither limit is a guarantee. The time and the heap are checked in the event loop of this process,
 * and the heap only while the thread answers. If this process is blocked for seconds, or the thread
 * does not answer, only Node's limit is left, and reaching it can end the process. No Markdown in our
 * tests did that. Only a process of its own would be certain.
 */
const FATAL_LIMIT_MB = 4_096;
const WATCH_INTERVAL_MS = 25;

interface ThreadFile {
  readonly url: URL;
  readonly execArgv: string[];
}

/**
 * `pnpm build:worker` puts every `*.worker.ts` beside `main.js`. In development and in tests the
 * source runs, and a thread does not inherit the loader for TypeScript.
 */
export function threadFile(moduleUrl: string): ThreadFile {
  return moduleUrl.endsWith(".ts")
    ? { url: new URL("./render.worker.ts", moduleUrl), execArgv: ["--import", "tsx"] }
    : { url: new URL("./render.worker.js", moduleUrl), execArgv: [] };
}

const CODES: readonly unknown[] = [
  "too_large",
  "too_slow",
  "failed",
] satisfies readonly MarkdownWarning[];

/**
 * The thread is not trusted more than the file that it read, so its answer has one of the two known
 * shapes or counts as a failure. This cannot tell whether the HTML is sanitised.
 */
function toResult(answer: unknown): MarkdownResult {
  if (typeof answer === "object" && answer !== null) {
    const { ok, html, code } = answer as Record<string, unknown>;
    if (ok === true && typeof html === "string") return { ok, html: html as SanitisedHtml };
    if (ok === false && CODES.includes(code)) return { ok, code: code as MarkdownWarning };
  }
  return { ok: false, code: "failed" };
}

/** One thread for one document, so nothing of a hostile file is left for the next one. */
export async function renderInThread(
  markdown: string,
  file: RepositoryFile,
  limits = LIMITS,
  thread = threadFile(import.meta.url),
): Promise<MarkdownResult> {
  const input: ThreadInput = { markdown, file };
  const worker = new Worker(thread.url, {
    name: "markdown",
    workerData: input,
    execArgv: thread.execArgv,
    // The parser needs none. This hides no secret from hostile code in the thread, which could still
    // read the variables of the process, its files and the network.
    env: {},
    resourceLimits: { maxOldGenerationSizeMb: FATAL_LIMIT_MB },
    // Kept from the log, because it could quote the source.
    stdout: true,
    stderr: true,
  });
  const { promise, resolve } = Promise.withResolvers<MarkdownResult>();
  const timer = setTimeout(() => resolve({ ok: false, code: "too_slow" }), limits.timeMs);
  const watch = setInterval(() => {
    worker.getHeapStatistics().then(
      ({ used_heap_size: used }) => {
        if (used > limits.memoryMb * MB) resolve({ ok: false, code: "failed" });
      },
      // The thread does not run yet or any more, and its events below decide.
      () => {},
    );
  }, WATCH_INTERVAL_MS);
  worker.once("message", (answer) => resolve(toResult(answer)));
  // The error is dropped on purpose: its text could quote the source.
  worker.once("error", () => resolve({ ok: false, code: "failed" }));
  worker.once("exit", () => resolve({ ok: false, code: "failed" }));
  try {
    return await promise;
  } finally {
    clearTimeout(timer);
    clearInterval(watch);
    // Not awaited: the caller gets its answer in time, also when the thread takes long to stop.
    void worker.terminate();
  }
}
