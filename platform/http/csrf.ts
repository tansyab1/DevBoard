import "server-only";
import type { CsrfRefusal } from "@/platform/logging/security-events";

/**
 * Why a state-changing request is refused, or `undefined` if it comes from our own pages (ADR-0003).
 *
 * The browser sets both headers, and a page cannot change them. `Sec-Fetch-Site` decides alone when it is
 * there; `Origin` helps only browsers without it. Both are compared as they are: a browser writes them in
 * one way only, and a repeated header arrives as one text with a comma. The values are public, so the
 * time of the comparison tells nothing.
 */
export function csrfRefusalOf(headers: Headers, appUrl: string): CsrfRefusal | undefined {
  const site = headers.get("sec-fetch-site");
  if (site !== null) return site === "same-origin" ? undefined : "cross_site";
  const origin = headers.get("origin");
  if (origin === null) return "missing_headers";
  // The configuration has already reduced APP_URL to its origin.
  return origin === appUrl ? undefined : "cross_site";
}
