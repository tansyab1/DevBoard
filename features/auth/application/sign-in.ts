import "server-only";
import { eq } from "drizzle-orm";
import { recordUsageEvent } from "@/features/usage/application";
import type { Database } from "@/platform/db";
import { signInWithLock, type LockedTransaction } from "@/platform/db/instance-lock";
import { instanceState } from "@/platform/db/schema";
import type { Logger } from "@/platform/logging";
import { recordSecurityEvent, type SignInRefusal } from "@/platform/logging/security-events";
import { checkAnswer, readAttempt, type GithubAnswer } from "../domain/attempt";
import {
  checkOwner,
  readSessionToken,
  type CheckedOwner,
  type OwnerAccount,
} from "../domain/session";

/** What GitHub says about who signed in. The token that was needed for it is revoked by then. */
export type Identification =
  { readonly account: OwnerAccount } | { readonly refusal: "github_error" | "github_timeout" };

/** What the sign-in needs. The callback route gives the real parts. */
export interface SignInParts {
  readonly appUrl: string;
  readonly ownerGithubId: number;
  readonly db: Database;
  readonly identify: (answer: GithubAnswer, log: Logger) => Promise<Identification>;
  readonly createSession: (
    tx: LockedTransaction,
    owner: CheckedOwner,
    previousToken?: string,
  ) => Promise<string>;
}

/** The request of the callback. Nothing in `query` has been checked. */
export interface CallbackRequest {
  readonly query: Parameters<typeof checkAnswer>[0];
  readonly cookieHeader: string | null;
  readonly requestId: string;
  readonly log: Logger;
}

export type SignInResult =
  /** `isImported`: there are apps to show, so the owner needs no onboarding. */
  | { readonly outcome: "signed_in"; readonly token: string; readonly isImported: boolean }
  | { readonly outcome: "other_account"; readonly account: OwnerAccount }
  /** `endsAttempt`: the answer belonged to the attempt of this browser, so its `state` is used up. */
  | { readonly outcome: "failed"; readonly endsAttempt: boolean };

/** An answer without the `state` of the attempt says nothing about it, for example in an older tab. */
const FOREIGN_ANSWER = new Set<SignInRefusal>(["missing_verifier", "invalid_state"]);

/**
 * The second half of the sign-in (ADR-0003): checks the answer of GitHub, asks who signed in, and creates a
 * session for the owner and for nobody else. Every request to GitHub is over before the lock is taken.
 *
 * Throws if the session could not be stored. Then nothing has changed, and nobody is signed in.
 */
export async function finishSignIn(
  { query, cookieHeader, requestId, log }: CallbackRequest,
  { appUrl, ownerGithubId, db, identify, createSession }: SignInParts,
): Promise<SignInResult> {
  const recordRefusal = (reason: SignInRefusal) =>
    recordSecurityEvent({ action: "sign_in_refusal", reason, requestId });

  const checked = checkAnswer(query, readAttempt(cookieHeader, appUrl));
  const identified = "answer" in checked ? await identify(checked.answer, log) : checked;
  if ("refusal" in identified) {
    recordRefusal(identified.refusal);
    return { outcome: "failed", endsAttempt: !FOREIGN_ANSWER.has(identified.refusal) };
  }

  const { account } = identified;
  const owner = checkOwner(account, ownerGithubId);
  if (!owner) {
    recordRefusal("other_account");
    return { outcome: "other_account", account };
  }

  const previousToken = readSessionToken(cookieHeader, appUrl);
  const { generation, ...session } = await signInWithLock(db, async (tx, state) => {
    // First, because its row makes two sign-ins wait for each other before one of them holds the state.
    const token = await createSession(tx, owner, previousToken);
    await tx
      .update(instanceState)
      .set({ status: "onboarding" })
      .where(eq(instanceState.status, "unconfigured"));
    return { token, isImported: state.status === "active", generation: state.dataGeneration };
  });
  recordSecurityEvent({ action: "sign_in_success", requestId });
  // With the generation of the sign-in, so that a deletion in between drops the event. The answer does not
  // depend on it.
  await recordUsageEvent(db, { generation, event: { name: "session_started", fields: {} } });
  return { outcome: "signed_in", ...session };
}
