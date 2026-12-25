import "server-only";
import type { Database } from "@/platform/db";
import { deleteWithLock, type LockedTransaction } from "@/platform/db/instance-lock";
import { ProblemError } from "@/platform/http/problem";
import { recordSecurityEvent } from "@/platform/logging/security-events";
import { requireOwner } from "./require-owner";

/** What ending every session needs. The route gives the real parts. */
export interface SignOutEverywhereParts {
  readonly appUrl: string;
  readonly db: Database;
  readonly isSessionActive: (tx: LockedTransaction, token: string) => Promise<boolean>;
  readonly endAllSessions: (tx: LockedTransaction<"update">) => Promise<void>;
}

export interface SignOutEverywhereRequest {
  readonly cookieHeader: string | null;
  readonly requestId: string;
}

/**
 * Ends every session, also the one of this request (R-046). The order of the lock decides about a sign-in at
 * the same moment: one that has it first ends too, and one that waits is a new sign-in and stays.
 *
 * Throws if that did not happen. Then every session is as it was. It records one event, whatever the number
 * of sessions.
 */
export async function signOutEverywhere(
  { cookieHeader, requestId }: SignOutEverywhereRequest,
  { appUrl, db, isSessionActive, endAllSessions }: SignOutEverywhereParts,
): Promise<void> {
  const event = { action: "sign_out", scope: "all", requestId } as const;
  try {
    await deleteWithLock(db, async (tx) => {
      // The session can have ended during the wait. Then this request may not end the sessions of a newer
      // sign-in. In the same transaction, because every waiting request already holds a connection.
      await requireOwner(cookieHeader, {
        appUrl,
        isSessionActive: (token) => isSessionActive(tx, token),
      });
      await endAllSessions(tx);
    });
  } catch (error) {
    // A refusal of the check above is no failed sign-out.
    if (!(error instanceof ProblemError)) recordSecurityEvent({ ...event, result: "failed" });
    throw error;
  }
  recordSecurityEvent({ ...event, result: "success" });
}
