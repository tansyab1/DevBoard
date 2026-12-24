import "server-only";

/** Who may send a browser to a page: only our own pages and the address bar, or other sites too. */
export type NavigationSource = "own-site" | "anywhere";

/** `none` is a typed address or a bookmark. A sibling host is `same-site` and may belong to somebody else. */
const OWN_SITE = new Set(["same-origin", "none"]);
/** The browser loads the page before anybody asked for it. The last two are of older browsers. */
const PURPOSE_HEADERS = ["sec-purpose", "purpose", "x-moz"];

/**
 * Whether the browser opens a page in a tab: no image, script, `fetch`, frame or prefetch.
 *
 * The browser sets these headers, and a page cannot change them. Each counts only if it is there, so older
 * browsers and other clients pass. They can also be forged outside a browser: this is no access check.
 */
export function isPageNavigation(headers: Headers, from: NavigationSource): boolean {
  const isAbsentOr = (name: string, isExpected: (value: string) => boolean) => {
    const value = headers.get(name);
    return value === null || isExpected(value);
  };
  return (
    isAbsentOr("sec-fetch-mode", (mode) => mode === "navigate") &&
    isAbsentOr("sec-fetch-dest", (destination) => destination === "document") &&
    isAbsentOr("sec-fetch-site", (site) => from === "anywhere" || OWN_SITE.has(site)) &&
    PURPOSE_HEADERS.every((name) => isAbsentOr(name, (purpose) => !purpose.includes("prefetch")))
  );
}
