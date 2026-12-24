import { ExternalLinkIcon } from "lucide-react";
import { useTranslations } from "next-intl";
import { cn } from "@/lib/utils";

/**
 * HTML that went through the pipeline of ADR-0006, whose last step sanitises it. A plain string does
 * not fit. Only the code that runs the pipeline, or reads its stored result, may use `as SanitisedHtml`.
 */
export type SanitisedHtml = string & { readonly __brand: "SanitisedHtml" };

export interface ProseProps {
  /** Its headings already start at `h3`, and its images are already links. */
  html: SanitisedHtml;
  /** "docs/roadmap.md" */
  sourcePath: string;
  /** The source on GitHub. */
  sourceHref: string;
  className?: string;
}

/** Tables and code wrap, so there is no scrolling box that a keyboard could not reach. */
const CONTENT = [
  "max-w-[72ch] text-base wrap-anywhere *:first:mt-0 *:last:mb-0",
  "[&_:is(h3,h4,h5,h6)]:mt-6 [&_:is(h3,h4,h5,h6)]:mb-2 [&_:is(h3,h4,h5,h6)]:font-semibold",
  "[&_h3]:text-xl [&_h4]:text-lg [&_:is(h5,h6)]:text-base",
  "[&_:is(p,ul,ol,pre,blockquote,table)]:my-4",
  "[&_ul]:list-disc [&_ol]:list-decimal [&_:is(ul,ol)]:pl-6 [&_li]:my-1 [&_li_:is(p,ul,ol)]:my-1",
  "[&_a]:text-primary [&_a]:underline [&_a]:underline-offset-4",
  "[&_code]:rounded-sm [&_code]:bg-muted [&_code]:px-1 [&_code]:font-mono [&_code]:text-sm",
  "[&_pre]:rounded-md [&_pre]:border [&_pre]:bg-muted [&_pre]:p-3 [&_pre]:text-sm [&_pre]:whitespace-pre-wrap [&_pre_code]:p-0",
  "[&_blockquote]:border-l-2 [&_blockquote]:pl-4 [&_blockquote]:text-muted-foreground",
  "[&_table]:w-full [&_table]:border-collapse [&_table]:text-sm",
  "[&_:is(th,td)]:border [&_:is(th,td)]:px-2 [&_:is(th,td)]:py-1 [&_:is(th,td)]:text-left [&_:is(th,td)]:align-top [&_th]:font-semibold",
  "[&_hr]:my-6",
];

/**
 * Markdown from a repository, set apart from DevBoard's own text by a line and its source. The only
 * component that inserts stored HTML (ADR-0006).
 */
export function Prose({ html, sourcePath, sourceHref, className }: ProseProps) {
  const t = useTranslations();

  return (
    <div data-slot="prose" className={cn("flex min-w-0 flex-col gap-4 border-t pt-3", className)}>
      <a
        href={sourceHref}
        target="_blank"
        rel="noopener noreferrer"
        className="inline-flex min-h-6 max-w-full items-center gap-1 self-start text-xs text-muted-foreground underline-offset-4 hover:text-foreground hover:underline"
      >
        <span className="min-w-0 wrap-anywhere">
          {t("appDetail.roadmap.source", { source: sourcePath })}
        </span>
        <ExternalLinkIcon aria-hidden="true" className="size-3.5 shrink-0" />{" "}
        <span className="sr-only">{t("common.opensGithub")}</span>
      </a>
      <div
        data-slot="prose-content"
        className={cn(CONTENT)}
        dangerouslySetInnerHTML={{ __html: html }}
      />
    </div>
  );
}
