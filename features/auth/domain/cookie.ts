/** All that a browser ignores before a name. `trim()` would also accept names that start with others. */
const SPACE_BEFORE_NAME = /^[ \t]+/;

const isSecure = (appUrl: string): boolean => appUrl.startsWith("https:");
/** Only `test` and `development` allow http, where a browser would refuse the prefix (ADR-0003). */
const fullName = (name: string, appUrl: string): string =>
  isSecure(appUrl) ? `__Host-${name}` : name;

/**
 * The value of a cookie in a `Cookie` header, or `undefined`. A repeated cookie counts as none: one of the
 * two was planted, and nothing tells which.
 */
export function onlyCookie(
  cookieHeader: string | null,
  name: string,
  appUrl: string,
): string | undefined {
  const start = `${fullName(name, appUrl)}=`;
  const [value, ...others] = (cookieHeader ?? "")
    .split(";")
    .map((pair) => pair.replace(SPACE_BEFORE_NAME, ""))
    .filter((pair) => pair.startsWith(start))
    .map((pair) => pair.slice(start.length));
  return others.length === 0 ? value : undefined;
}

/** A value of `Set-Cookie` with the flags of ADR-0003. A lifetime of 0 removes the cookie. */
export function setCookie(
  name: string,
  value: string,
  maxAgeSeconds: number,
  appUrl: string,
): string {
  const parts = [
    `${fullName(name, appUrl)}=${value}`,
    "HttpOnly",
    "SameSite=Lax",
    "Path=/",
    `Max-Age=${maxAgeSeconds}`,
  ];
  return [...parts, ...(isSecure(appUrl) ? ["Secure"] : [])].join("; ");
}
