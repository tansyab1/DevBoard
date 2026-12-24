import "server-only";
import { ProblemError } from "@/platform/http/problem";
import { readSessionToken } from "../domain/session";

/** What the check needs. `infrastructure/owner-check.ts` gives the real one. */
export interface OwnerCheck {
  readonly appUrl: string;
  /** Whether the token belongs to a session of the owner that has not ended. */
  readonly isSessionActive: (token: string) => Promise<boolean>;
}

/**
 * Lets the signed-in owner through, and throws `unauthenticated` for everybody else, without a hint why
 * (ADR-0003). An outage of the database throws its own error, for a valid session and an unknown one
 * alike: nobody gets in, and nobody is told to sign in again (NR-015).
 *
 * Route handlers get this check from `defineRoute()`, and pages from `requireOwnerPage()`.
 */
export async function requireOwner(cookieHeader: string | null, check: OwnerCheck): Promise<void> {
  const token = readSessionToken(cookieHeader, check.appUrl);
  if (token === undefined || !(await check.isSessionActive(token))) {
    throw new ProblemError("unauthenticated");
  }
}
