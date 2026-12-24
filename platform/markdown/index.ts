import "server-only";
import type { RepositoryFile } from "./links";
import type { MarkdownResult } from "./result";
import { renderInThread } from "./thread";

export type { RepositoryFile } from "./links";
export type { MarkdownResult, MarkdownWarning } from "./result";

const MB = 1_024 * 1_024;
/** NR-010. The caller refuses a larger file before the download; this is the second check. */
export const MAX_SOURCE_BYTES = MB;

/**
 * Stored beside the HTML as `renderer_version`. Raise it with every change of the output, also one
 * that comes from a new version of a library: stored sources are then rendered again.
 */
export const RENDERER_VERSION = 1;

/**
 * Turns Markdown that other people wrote into HTML for `Prose` (ADR-0006). Only the `worker` process
 * calls it, at sync time. It does not reject because of the content: every such failure is a code.
 */
export async function renderMarkdown(
  markdown: string,
  file: RepositoryFile,
): Promise<MarkdownResult> {
  if (Buffer.byteLength(markdown) > MAX_SOURCE_BYTES) return { ok: false, code: "too_large" };
  return renderInThread(markdown, file);
}
