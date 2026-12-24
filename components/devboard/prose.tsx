import { ExternalLinkIcon } from "lucide-react";
import { useTranslations } from "next-intl";
import type { SanitisedHtml } from "@/lib/sanitised-html";
import { cn } from "@/lib/utils";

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
  "max-w-[72ch] border-l pl-4 text-base wrap-anywhere *:first:mt-0 *:last:mb-0",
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
 * The `external-link` icon of 12 px after each link that leaves DevBoard (ux-spec "External links").
 * Its words are in the HTML already, so a screen reader gets an empty text here. It is a clipped box in the colour of the link:
 * the content security policy blocks an image from a `data:` address.
 *
 * The box is inline and holds a word joiner, because a line can break before an `inline-block` or
 * before padding, which would leave the icon alone on the next line. The height of such a box comes
 * from its font: 1.21 times the size in Inter.
 */
const LEAVES_DEVBOARD = [
  "[&_a[href^=http]]:after:ms-0.5 [&_a[href^=http]]:after:bg-current [&_a[href^=http]]:after:pe-3",
  "[&_a[href^=http]]:after:text-[length:calc(var(--space-3)/1.21)]",
  String.raw`[&_a[href^=http]]:after:content-['\2060'_/_'']`,
  // The box with its gap, then the arrow.
  "[&_a[href^=http]]:after:[clip-path:polygon(45.8%_20.8%,14.6%_20.8%,8.3%_27.1%,8.3%_85.4%,14.6%_91.7%,72.9%_91.7%,79.2%_85.4%,79.2%_54.2%,70.8%_54.2%,70.8%_83.3%,16.7%_83.3%,16.7%_29.2%,45.8%_29.2%,45.8%_20.8%,58.3%_8.3%,91.7%_8.3%,91.7%_41.7%,83.3%_41.7%,83.3%_22.5%,44.6%_61.2%,38.8%_55.4%,77.5%_16.7%,58.3%_16.7%,58.3%_8.3%)]",
  // Forced colours would paint the box like the page.
  "forced-colors:[&_a[href^=http]]:after:bg-[LinkText] forced-colors:[&_a[href^=http]]:after:forced-color-adjust-none",
];

/**
 * Markdown from a repository, set apart from DevBoard's own text by its source above it and by a line
 * along its whole length (T28). Content can draw a line across, but not end the one beside it. The only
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
        className={cn(CONTENT, LEAVES_DEVBOARD)}
        dangerouslySetInnerHTML={{ __html: html }}
      />
    </div>
  );
}
