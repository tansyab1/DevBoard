import { Worker } from "node:worker_threads";
import type { RepositoryFile } from "./links";
import type { ThreadInput } from "./render.worker";
import type { MarkdownResult } from "./result";

const SECOND_MS = 1_000;
/** ADR-0006 and NR-010: 5 seconds for each parse, from the start of its thread, and a memory cap. */
export const LIMITS = { timeMs: 5 * SECOND_MS, memoryMb: 512 };

const MB = 1_024 * 1_024;
/**
 * Node's own limit is not safe as the memory cap: when one large array reaches it, as the parser's
 * list of events does, V8 ends the whole process and not only the thread. So this process watches the
 * heap of the thread, and Node's limit stays far above what the parser can fill in 5 seconds. That
 * holds as long as the thread answers, which every parse in our tests did. Only a process of its own
 * would be certain.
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
    // The parser needs no secret of this process.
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
  worker.once("message", resolve);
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
