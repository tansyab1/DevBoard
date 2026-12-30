import type { Options } from "rehype-sanitize";

/** Every `id` starts with this, so none can stand for a name that a script reads (ADR-0006). */
export const ID_PREFIX = "user-content-";

/** The one form of the box in which a table scrolls. No word of the file is part of it. */
export const TABLE_BOX = { role: "region", tabIndex: 0, ariaLabel: "Table" };

/**
 * All that repository content may contain. What is not here is removed: an element goes and leaves its
 * text, an attribute goes completely. Do not start from the default list of the package, which also
 * allows images, form fields and `name`.
 */
export const ALLOWED: Options = {
  tagNames: [
    ...["h3", "h4", "h5", "h6", "p", "br", "hr", "blockquote", "div"],
    ...["strong", "em", "del", "sup", "span", "a", "code", "pre"],
    ...["ul", "ol", "li", "table", "thead", "tbody", "tr", "th", "td"],
  ],
  attributes: {
    a: [
      ["href", /^(?:https?:\/\/|mailto:|#user-content-)/],
      ["target", "_blank"],
      ["rel", "noopener", "noreferrer"],
      ["id", /^user-content-/],
      ["ariaLabel", /^Back to reference [\d-]+$/],
    ],
    div: Object.entries(TABLE_BOX),
    li: [["id", /^user-content-/]],
    ol: ["start"],
    span: [
      ["className", "sr-only"],
      ["ariaHidden", "true"],
      ["dir", "ltr"],
    ],
  },
  // Whatever else a `div` had, it leaves with exactly this.
  required: { div: TABLE_BOX },
  ancestors: {
    li: ["ul", "ol"],
    thead: ["table"],
    tbody: ["table"],
    tr: ["table"],
    th: ["table"],
    td: ["table"],
  },
  protocols: { href: ["https", "http", "mailto"] },
  // The `id` values have their prefix already, and one without it is removed.
  clobber: [],
  strip: ["script", "style"],
  allowComments: false,
  allowDoctypes: false,
};
