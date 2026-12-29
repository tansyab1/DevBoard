"use client";

import { ExternalLinkIcon } from "lucide-react";
import { useTranslations } from "next-intl";
import type { RefCallback } from "react";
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

/**
 * Code wraps. A table keeps its words whole and scrolls in the box that the pipeline puts around it, the
 * only `div` of the content. A cell is at most as wide as that box, so a longer word breaks. The box is
 * `relative` to hold the unseen words of its links, which would make the page wider.
 */
const CONTENT = [
  "max-w-[72ch] border-l pl-4 text-base wrap-anywhere *:first:mt-0 *:last:mb-0",
  "[&_:is(h3,h4,h5,h6)]:mt-6 [&_:is(h3,h4,h5,h6)]:mb-2 [&_:is(h3,h4,h5,h6)]:font-semibold",
  "[&_h3]:text-xl [&_h4]:text-lg [&_:is(h5,h6)]:text-base",
  "[&_:is(p,ul,ol,pre,blockquote,div)]:my-4",
  "[&_ul]:list-disc [&_ol]:list-decimal [&_:is(ul,ol)]:pl-6 [&_li]:my-1 [&_li_:is(p,ul,ol)]:my-1",
  "[&_a]:text-primary [&_a]:underline [&_a]:underline-offset-4",
  "[&_code]:rounded-sm [&_code]:bg-muted [&_code]:px-1 [&_code]:font-mono [&_code]:text-sm",
  "[&_pre]:rounded-md [&_pre]:border [&_pre]:bg-muted [&_pre]:p-3 [&_pre]:text-sm [&_pre]:whitespace-pre-wrap [&_pre_code]:p-0",
  "[&_blockquote]:border-l-2 [&_blockquote]:pl-4 [&_blockquote]:text-muted-foreground",
  "[&_div]:relative [&_div]:@container [&_div]:overflow-x-auto [&_div]:wrap-break-word [&_:is(th,td)]:max-w-[100cqi]",
  "[&_table]:w-full [&_table]:border-collapse [&_table]:text-sm",
  "[&_:is(th,td)]:border [&_:is(th,td)]:px-2 [&_:is(th,td)]:py-1 [&_:is(th,td)]:text-left [&_:is(th,td)]:align-top [&_th]:font-semibold",
  "[&_hr]:my-6",
];

/**
 * The `external-link` icon of 12 px after each link that leaves DevBoard (ux-spec "External links").
 * Its words are in the HTML already, so a screen reader gets an empty text here. It is a clipped box
 * in the colour of the link: the content security policy blocks an image from a `data:` address.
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

const TABLE_BOX = ":scope div:has(> table)";

/**
 * The stored box is a named region and a stop for the keyboard. That is of use only while the table is
 * wider than the text (accessibility.md §3), so both go while it fits.
 */
function watchTableBoxes(content: HTMLElement): () => void {
  const boxes = [...content.querySelectorAll<HTMLElement>(TABLE_BOX)].map((box) => ({
    box,
    stored: [...box.attributes].map(({ name, value }) => [name, value] as const),
  }));
  const show = ({ box, stored }: (typeof boxes)[number], isStop: boolean) => {
    for (const [name, value] of stored) {
      if (isStop) box.setAttribute(name, value);
      else box.removeAttribute(name);
    }
  };
  // It also reports once at the start.
  const observer = new ResizeObserver(() => {
    for (const entry of boxes) show(entry, entry.box.scrollWidth > entry.box.clientWidth);
  });
  for (const { box } of boxes) {
    // The table too: it can grow in the same box, for example when the font has loaded.
    for (const element of [box, ...box.children]) observer.observe(element);
  }
  return () => {
    observer.disconnect();
    for (const entry of boxes) show(entry, true);
  };
}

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
        // Other HTML is another element, so that its boxes are found.
        key={html}
        // React passes no `null` to a function that returns a clean-up, but its type allows it.
        ref={watchTableBoxes as RefCallback<HTMLElement>}
        data-slot="prose-content"
        className={cn(CONTENT, LEAVES_DEVBOARD)}
        dangerouslySetInnerHTML={{ __html: html }}
      />
    </div>
  );
}
