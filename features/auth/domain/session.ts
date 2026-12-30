import { createHash, randomBytes } from "node:crypto";
import { onlyCookie, setCookie } from "./cookie";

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

declare const isChecked: unique symbol;
/** An account that `checkOwner()` has let through. Nothing else gives this type. */
export type CheckedOwner = OwnerAccount & { readonly [isChecked]: true };

/**
 * The account, if it is the one of `OWNER_GITHUB_ID`. Only the numeric ID counts: a login name can be
 * changed, and then somebody else can take it (R-002).
 */
export const checkOwner = (
  account: OwnerAccount,
  ownerGithubId: number,
): CheckedOwner | undefined =>
  account.githubUserId === ownerGithubId ? (account as CheckedOwner) : undefined;

const TOKEN_BYTES = 32;
/** 32 bytes in base64url. */
const TOKEN = /^[\w-]{43}$/;
const COOKIE = "devboard_session";
const HOUR_SECONDS = 3_600;

export const createSessionToken = (): string => randomBytes(TOKEN_BYTES).toString("base64url");

/** What the database holds in place of the token. No salt is needed, because nobody can guess 256 bits. */
export const hashSessionToken = (token: string): string =>
  createHash("sha256").update(token).digest("hex");

/** The token in a `Cookie` header, or `undefined`. A repeated cookie counts as none. */
export function readSessionToken(cookieHeader: string | null, appUrl: string): string | undefined {
  const value = onlyCookie(cookieHeader, COOKIE, appUrl);
  return value !== undefined && TOKEN.test(value) ? value : undefined;
}

/** The value of `Set-Cookie`. The browser keeps the cookie for 30 days; the server decides about the rest. */
export const sessionCookie = (token: string, appUrl: string): string =>
  setCookie(COOKIE, token, ABSOLUTE_LIMIT_HOURS * HOUR_SECONDS, appUrl);

/** The value of `Set-Cookie` that removes the cookie from the browser. */
export const endedSessionCookie = (appUrl: string): string => setCookie(COOKIE, "", 0, appUrl);
