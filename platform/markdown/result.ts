import type { SanitisedHtml } from "@/lib/sanitised-html";

/** Fits the check on `repo_documents.warning_code`. */
export type MarkdownWarning =
  /** The source is over 1 MB. */
  | "too_large"
  /** The parse did not end in time. */
  | "too_slow"
  /** The parse ran out of memory or stack, its process broke, or its HTML is over the limit for HTML. */
  | "failed";

/** Never holds an error text, because that could quote the source. */
export type MarkdownResult =
  | { readonly ok: true; readonly html: SanitisedHtml }
  | {
      readonly ok: false;
      readonly code: MarkdownWarning;
      /** The system gave no process, which says nothing about the source. The next sync has to try it. */
      readonly isUntried?: true;
    };
