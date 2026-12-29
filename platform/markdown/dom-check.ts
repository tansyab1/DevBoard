import type { Element as HastElement, Root, Text as HastText } from "hast";

/** Every attribute that the output may have, by element. Written by hand, not read from the schema. */
const ATTRIBUTES: Record<string, readonly string[]> = {
  a: ["href", "target", "rel", "id", "aria-label"],
  div: ["role", "tabindex", "aria-label"],
  li: ["id"],
  ol: ["start"],
  span: ["class", "aria-hidden", "dir"],
};
const ELEMENTS = [
  ...[
    "a",
    "blockquote",
    "br",
    "code",
    "del",
    "div",
    "em",
    "h3",
    "h4",
    "h5",
    "h6",
    "hr",
    "li",
    "ol",
    "p",
  ],
  ...["pre", "span", "strong", "sup", "table", "tbody", "td", "th", "thead", "tr", "ul"],
];

/** The tree that a browser makes of the HTML. */
export function parseHtml(html: string): DocumentFragment {
  const template = document.createElement("template");
  template.innerHTML = html;
  return template.content;
}

/** What is in the HTML but not in the allow-list. */
export function findings(html: string): string[] {
  return [...parseHtml(html).querySelectorAll("*")].flatMap((element) => {
    const name = element.localName;
    const found = ELEMENTS.includes(name) ? [] : [`<${name}>`];
    if (element.namespaceURI !== "http://www.w3.org/1999/xhtml") found.push(`foreign <${name}>`);
    for (const { name: key, value } of element.attributes) {
      if (!ATTRIBUTES[name]?.includes(key)) found.push(`<${name} ${key}>`);
      if (!isSafeValue(key, value, name)) found.push(`${key}=${value}`);
    }
    if (
      name === "div" &&
      !(element.children.length === 1 && element.querySelector(":scope > table"))
    )
      found.push("a box without a table");
    if (name === "table" && element.parentElement?.localName !== "div")
      found.push("a table without a box");
    return found;
  });
}

function isSafeValue(key: string, value: string, element: string): boolean {
  switch (key) {
    case "href":
      return /^(https?:\/\/|mailto:|#user-content-)/.test(value);
    case "id":
      return value.startsWith("user-content-");
    case "class":
      return value === "sr-only";
    case "role":
      return value === "region";
    case "tabindex":
      return value === "0";
    case "aria-label":
      return element !== "div" || value === "Table";
    case "aria-hidden":
      return value === "true";
    case "dir":
      return value === "ltr";
    case "target":
      return value === "_blank";
    case "rel":
      return value === "noopener noreferrer";
    default:
      return true;
  }
}

type Simple = string | { name: string; children: Simple[] };

/** Joins neighbouring texts, which a parser always does. */
function joined(parts: Simple[]): Simple[] {
  return parts.reduce<Simple[]>((all, part) => {
    const last = all.at(-1);
    if (typeof part !== "string" || typeof last !== "string") return [...all, part];
    return [...all.slice(0, -1), last + part];
  }, []);
}

/** The parsed HTML in a form that can be compared. */
export function simpleDom(node: Node): Simple[] {
  return joined(
    [...node.childNodes].map((child) =>
      child instanceof Element
        ? { name: child.localName, children: simpleDom(child) }
        : String(child.nodeValue),
    ),
  );
}

/** The sanitised tree in the same form. It has only elements and texts. */
export function simpleHast({ children }: Root | HastElement): Simple[] {
  const parts = (children as (HastElement | HastText)[]).map((child) =>
    child.type === "element" ? { name: child.tagName, children: simpleHast(child) } : child.value,
  );
  return joined(parts).filter((part) => part !== "");
}
