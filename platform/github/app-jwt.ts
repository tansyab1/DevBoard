import "server-only";
import type { KeyObject } from "node:crypto";
import { SignJWT } from "jose";

const SECOND = 1_000;
/** GitHub's advice against clocks that do not agree: a JWT from the future is refused. */
const BACKDATED_SECONDS = 60;
/** ADR-0002, and the longest life that GitHub accepts. It counts from `iat`. */
const LIFETIME_SECONDS = 10 * 60;

/**
 * Proves to GitHub that DevBoard is the App. Only `worker` has the key. The JWT is made for one request
 * and never kept. `now` is a date in milliseconds.
 */
export function signAppJwt(appId: number, key: KeyObject, now: number): Promise<string> {
  const issuedAt = Math.floor(now / SECOND) - BACKDATED_SECONDS;
  return new SignJWT()
    .setProtectedHeader({ alg: "RS256" })
    .setIssuer(String(appId))
    .setIssuedAt(issuedAt)
    .setExpirationTime(issuedAt + LIFETIME_SECONDS)
    .sign(key);
}
