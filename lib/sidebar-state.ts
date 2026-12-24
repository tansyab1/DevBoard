/**
 * The choice of the owner between the wide sidebar and the rail, in a cookie: the server reads it, so the
 * first paint is right. It holds one word without personal data.
 *
 * Name, prefix and flags follow the session cookie (ADR-0003). It cannot be `HttpOnly`, because the page
 * writes it.
 */
const NAME = "devboard_sidebar";
const OPEN = "open";
const CLOSED = "closed";
const YEAR_SECONDS = 31_536_000;

/** Only `test` and `development` allow http, where a browser refuses the prefix. */
export const sidebarCookieName = (isSecure: boolean): string =>
  isSecure ? `__Host-${NAME}` : NAME;

/** Every other value counts as the default, so nothing of the cookie itself goes any further. */
export const isSidebarOpen = (value: string | undefined): boolean => value !== CLOSED;

/** Keeps the choice in this browser. */
export function storeSidebarState(isOpen: boolean): void {
  const isSecure = location.protocol === "https:";
  const flags = ["SameSite=Lax", "Path=/", `Max-Age=${YEAR_SECONDS}`];
  document.cookie = [
    `${sidebarCookieName(isSecure)}=${isOpen ? OPEN : CLOSED}`,
    ...flags,
    ...(isSecure ? ["Secure"] : []),
  ].join("; ");
}
