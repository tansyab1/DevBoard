import type { Element, ElementContent, Root, RootContent } from "hast";
import { visit } from "unist-util-visit";
import { TABLE_BOX } from "./allow-list";
import { isVisible, unnamedHost } from "./link-text";
import { GITHUB_HOST, linkResolver, type RepositoryFile } from "./links";

/** The page has `h1` and `h2` (ux-spec S3). */
const FIRST_LEVEL = 3;
const LAST_LEVEL = 6;
const HEADING = /^h[1-6]$/;

const OPENS_SITE = "(opens external site)";
const OPENS_GITHUB = "(opens GitHub)";

interface Context {
  readonly resolve: (href: string) => string | undefined;
  readonly demote: (tagName: string) => string;
  readonly isInLink: boolean;
}
type Rewrite = (element: Element, context: Context) => ElementContent[];

/**
 * What DevBoard changes in the tree before it is sanitised (ADR-0006, step 3). An element without an
 * entry stays as it is.
 */
const REWRITES: Readonly<Partial<Record<string, Rewrite>>> = {
  a: rewriteLink,
  img: rewriteImage,
  input: rewriteCheckbox,
  table: boxTable,
};

export function rewrite(file: RepositoryFile): (tree: Root) => Root {
  const resolve = linkResolver(file);
  return (tree) => {
    const context = { resolve, demote: demotion(tree), isInLink: false };
    return { ...tree, children: rewriteAll(tree.children, context) };
  };
}

function rewriteAll<T extends RootContent>(nodes: T[], context: Context): (T | ElementContent)[] {
  return nodes.flatMap((node): (T | ElementContent)[] => {
    if (node.type === "text") return [text(node.value)];
    if (node.type !== "element") return [node];
    const special = REWRITES[node.tagName];
    if (special) return special(node, context);
    return [{ ...node, tagName: context.demote(node.tagName), children: inside(node, context) }];
  });
}

function inside(element: Element, context: Context): ElementContent[] {
  return rewriteAll(element.children, context);
}

/** The highest heading of the file becomes `h3`, and the others keep their distance to it. */
function demotion(tree: Root): Context["demote"] {
  let highest = LAST_LEVEL;
  visit(tree, "element", ({ tagName }) => {
    if (HEADING.test(tagName)) highest = Math.min(highest, Number(tagName[1]));
  });
  return (tagName) =>
    HEADING.test(tagName)
      ? `h${Math.min(LAST_LEVEL, Number(tagName[1]) - highest + FIRST_LEVEL)}`
      : tagName;
}

function rewriteLink(element: Element, context: Context): ElementContent[] {
  // A browser ends the outer link where an inner one starts. Only a footnote can be such a link.
  if (context.isInLink) return inside(element, context);

  const { href, id, ariaLabel, dataFootnoteRef, dataFootnoteBackref } = element.properties;
  // Markdown cannot set these two, so this link was made for a footnote.
  if (dataFootnoteRef !== undefined || dataFootnoteBackref !== undefined) {
    return [
      { ...element, properties: { href, id, ariaLabel }, children: inside(element, context) },
    ];
  }

  const address = context.resolve(String(href));
  if (address === undefined) return inside(element, context);
  const children = inside(element, { ...context, isInLink: true });
  const shown = textOf(children);
  // Nobody would see it, but a keyboard would stop at it.
  if (!isVisible(shown)) return children;
  return [link(address, [...children, ...realHost(shown, address), ...destination(address)])];
}

/** Images are never loaded (A-UX8). */
function rewriteImage({ properties }: Element, context: Context): ElementContent[] {
  const name = properties.alt ? `Image: ${String(properties.alt)}` : "Image";
  const address = context.isInLink ? undefined : context.resolve(String(properties.src));
  if (address === undefined) return [text(name)];
  return [link(address, [text(name), ...realHost(name, address), text(` ${OPENS_SITE}`)])];
}

/** The box of a task list. A form field of someone else has no place here, and it would need a name. */
function rewriteCheckbox({ properties }: Element): ElementContent[] {
  return [
    span({ className: ["sr-only"] }, properties.checked ? "Done:" : "To do:"),
    span({ ariaHidden: "true" }, properties.checked ? "☑" : "☐"),
  ];
}

/** Every table gets the box, because only a browser knows whether it is too wide for the text. */
function boxTable(table: Element, context: Context): ElementContent[] {
  const inner = { ...table, children: inside(table, context) };
  return [{ type: "element", tagName: "div", properties: { ...TABLE_BOX }, children: [inner] }];
}

function link(href: string, children: ElementContent[]): Element {
  const properties = { href, target: "_blank", rel: ["noopener", "noreferrer"] };
  return { type: "element", tagName: "a", properties, children };
}

/** Where a link leads, for its accessible name (ux-spec "External links"). An e-mail opens no site. */
function destination(address: string): ElementContent[] {
  const { protocol, host } = new URL(address);
  if (protocol === "mailto:") return [];
  const words = host === GITHUB_HOST ? OPENS_GITHUB : OPENS_SITE;
  return [span({ className: ["sr-only"] }, ` ${words}`)];
}

/** Text that names another host than the link has is followed by the real one: " (evil.example)". */
function realHost(shown: string, address: string): ElementContent[] {
  const host = unnamedHost(shown, new URL(address));
  // With a direction of its own, as marks of direction in the text could turn it around.
  return host === undefined ? [] : [text(" "), span({ dir: "ltr" }, `(${host})`)];
}

function textOf(children: ElementContent[]): string {
  const parts: string[] = [];
  visit({ type: "root", children }, "text", ({ value }) => {
    parts.push(value);
  });
  return parts.join("");
}

function span(properties: Element["properties"], value: string): Element {
  return { type: "element", tagName: "span", properties, children: [text(value)] };
}

/** HTML turns a carriage return into a line break, so the browser would read another tree. */
function text(value: string): ElementContent {
  return { type: "text", value: value.replace(/\r\n?/g, "\n") };
}
