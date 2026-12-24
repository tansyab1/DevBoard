import type { Root } from "hast";
import type { Root as MarkdownRoot } from "mdast";
import { createHash } from "node:crypto";
import rehypeSanitize from "rehype-sanitize";
import rehypeStringify from "rehype-stringify";
import remarkGfm from "remark-gfm";
import remarkParse from "remark-parse";
import remarkRehype from "remark-rehype";
import { unified } from "unified";
import { visit } from "unist-util-visit";
import type { SanitisedHtml } from "@/lib/sanitised-html";
import { ALLOWED, ID_PREFIX } from "./allow-list";
import type { RepositoryFile } from "./links";
import type { MarkdownResult } from "./result";
import { rewrite } from "./rewrite";

const MB = 1_024 * 1_024;
/** A small source can repeat one long address many times. No document of 1 MB needs more than this. */
export const MAX_HTML_BYTES = 5 * MB;
const SCOPE_LENGTH = 12;

/** The steps of ADR-0006, in its order. Sanitising stays the last one that touches the tree. */
export function pipeline(file: RepositoryFile) {
  return unified()
    .use(remarkParse)
    .use(remarkGfm)
    .use(() => numberFootnotes)
    .use(remarkRehype, {
      clobberPrefix: `${ID_PREFIX}${scope(file)}-`,
      // Not a heading, which would change the outline of the document.
      footnoteLabelTagName: "p",
      footnoteLabelProperties: {},
    })
    .use(() => rewrite(file))
    .use(rehypeSanitize, ALLOWED)
    .use(rehypeStringify)
    .freeze();
}

/**
 * The library makes each `id` from the name of the footnote, and then the second reference to "x" and
 * the first one to "x-2" get the same. Numbers cannot clash, and nobody sees the names.
 */
function numberFootnotes(tree: MarkdownRoot): void {
  const numbers = new Map<string, string>();
  visit(tree, (node) => {
    if (node.type !== "footnoteReference" && node.type !== "footnoteDefinition") return;
    const name = node.identifier.toUpperCase();
    const number = numbers.get(name) ?? String(numbers.size + 1);
    numbers.set(name, number);
    node.identifier = number;
  });
}

/** One page shows several documents, and their footnotes must not have the same `id`. */
function scope({ owner, repo, ref, path }: RepositoryFile): string {
  const name = JSON.stringify([owner, repo, ref, path]);
  return createHash("sha256").update(name).digest("hex").slice(0, SCOPE_LENGTH);
}

/** The sanitised tree. Without the limits of `renderMarkdown`, so only the thread and tests use it. */
export function toTree(markdown: string, file: RepositoryFile): Root {
  const steps = pipeline(file);
  // Half of a surrogate pair cannot be stored as UTF-8.
  return steps.runSync(steps.parse(markdown.toWellFormed()));
}

/** See `toTree`: only the thread and tests use it. */
export function render(markdown: string, file: RepositoryFile): MarkdownResult {
  const html = pipeline(file).stringify(toTree(markdown, file));
  if (Buffer.byteLength(html) > MAX_HTML_BYTES) return { ok: false, code: "too_large" };
  return { ok: true, html: html as SanitisedHtml };
}
