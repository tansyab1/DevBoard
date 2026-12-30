import "server-only";
import type { ParseBudget } from "./budget";
import type { RepositoryFile } from "./links";
import type { MarkdownResult } from "./result";
import { LIMITS, renderInProcess } from "./thread";

export { createParseBudget, type ParseBudget } from "./budget";
export type { RepositoryFile } from "./links";
export type { MarkdownResult, MarkdownWarning } from "./result";

const MB = 1_024 * 1_024;
/** NR-010. The caller refuses a larger file before the download; this is the second check. */
export const MAX_SOURCE_BYTES = MB;

/**
 * Stored beside the HTML as `renderer_version`. Raise it with every change of the output, also one
 * that comes from a new version of a library: stored sources are then rendered again.
 */
export const RENDERER_VERSION = 3;

/**
 * The oldest version whose HTML may still be shown. Raise it to the new `RENDERER_VERSION` when that one closes a
 * hole: when an older one let something through that `rehype-sanitize` or the rules for links must stop. Until the
 * pipeline has made a text again, the pages then say that it is not processed yet. A change of the looks only does
 * not need it.
 */
export const SAFE_SINCE_VERSION = 1;

/** The parse that ends last. It never rejects, so no failure can stop the documents behind it. */
let last: Promise<unknown> = Promise.resolve();

/**
 * Turns Markdown that other people wrote into HTML for `Prose` (ADR-0006). Only the `worker` process
 * calls it, at sync time. It does not reject because of the content: every such failure is a code.
 *
 * One document at a time in this process, because each parse may use 512 MB and slows down the others.
 * The 5 seconds of a document start with its own process, not while it waits.
 *
 * The signal of the job ends the wait and the process. Then this rejects with its reason, and at once for a
 * document that waits: those of other jobs before it can take longer than the job has left.
 *
 * `null` if the budget is spent: nobody has tried the document, so this is no failure, and it has to come again.
 * A caller with a budget asks for one document after the other. Then all jobs that wait take turns, too.
 */
export async function renderMarkdown(
  markdown: string,
  file: RepositoryFile,
  signal: AbortSignal | undefined,
  budget?: ParseBudget,
): Promise<MarkdownResult | null> {
  if (Buffer.byteLength(markdown) > MAX_SOURCE_BYTES) return { ok: false, code: "too_large" };
  signal?.throwIfAborted();
  if (budget?.isSpent()) return null;
  const { promise: ended, reject } = Promise.withResolvers<never>();
  const leave = () => reject(signal?.reason);
  signal?.addEventListener("abort", leave, { once: true });
  const result = last.then(() => {
    signal?.throwIfAborted();
    // The wait can have been long.
    if (budget?.isSpent()) return null;
    const parse = () => renderInProcess(markdown, file, { ...LIMITS, signal });
    return budget ? budget.measure(parse) : parse();
  });
  last = result.catch(() => {});
  try {
    return await Promise.race([result, ended]);
  } finally {
    signal?.removeEventListener("abort", leave);
  }
}
