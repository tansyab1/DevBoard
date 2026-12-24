import { createHash, randomBytes } from "node:crypto";

const DAY_HOURS = 24;
/** ADR-0003. Counted in hours, because a day of PostgreSQL has 23 or 25 of them at a change of the clock. */
export const IDLE_LIMIT_HOURS = 7 * DAY_HOURS;
export const ABSOLUTE_LIMIT_HOURS = 30 * DAY_HOURS;
/**
 * The last use is stored at most once in this time, so that most requests only read. A session can
 * therefore end up to an hour before its 7 idle days are over, but never after them.
 */
export const LAST_USE_STEP_HOURS = 1;

/** The GitHub account that signs in, as GitHub describes it. */
export interface OwnerAccount {
  readonly githubUserId: number;
  readonly login: string;
  readonly displayName: string | null;
  readonly avatarUrl: string | null;
}

const TOKEN_BYTES = 32;
/** 32 bytes in base64url. */
const TOKEN = /^[\w-]{43}$/;
const COOKIE = "devboard_session";
/** All that a browser ignores before a name. `trim()` would also accept names that start with others. */
const SPACE_BEFORE_NAME = /^[ \t]+/;
const HOUR_SECONDS = 3_600;

export const createSessionToken = (): string => randomBytes(TOKEN_BYTES).toString("base64url");

/** What the database holds in place of the token. No salt is needed, because nobody can guess 256 bits. */
export const hashSessionToken = (token: string): string =>
  createHash("sha256").update(token).digest("hex");

const isSecure = (appUrl: string): boolean => appUrl.startsWith("https:");
/** Only `test` and `development` allow http, where a browser would refuse the prefix. */
const cookieName = (appUrl: string): string => (isSecure(appUrl) ? `__Host-${COOKIE}` : COOKIE);

/**
 * The token in a `Cookie` header, or `undefined`. A repeated cookie counts as none: one of the two was
 * planted, and nothing tells which.
 */
export function readSessionToken(cookieHeader: string | null, appUrl: string): string | undefined {
  const start = `${cookieName(appUrl)}=`;
  const [value, ...others] = (cookieHeader ?? "")
    .split(";")
    .map((pair) => pair.replace(SPACE_BEFORE_NAME, ""))
    .filter((pair) => pair.startsWith(start))
    .map((pair) => pair.slice(start.length));
  return value !== undefined && others.length === 0 && TOKEN.test(value) ? value : undefined;
}

/** The value of `Set-Cookie`. The browser keeps the cookie for 30 days; the server decides about the rest. */
export const sessionCookie = (token: string, appUrl: string): string =>
  setCookie(token, ABSOLUTE_LIMIT_HOURS * HOUR_SECONDS, appUrl);

/** The value of `Set-Cookie` that removes the cookie from the browser. */
export const endedSessionCookie = (appUrl: string): string => setCookie("", 0, appUrl);

function setCookie(value: string, maxAgeSeconds: number, appUrl: string): string {
  const parts = [
    `${cookieName(appUrl)}=${value}`,
    "HttpOnly",
    "SameSite=Lax",
    "Path=/",
    `Max-Age=${maxAgeSeconds}`,
  ];
  return [...parts, ...(isSecure(appUrl) ? ["Secure"] : [])].join("; ");
}
