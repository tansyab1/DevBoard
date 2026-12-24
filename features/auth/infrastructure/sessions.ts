import "server-only";
import { and, eq, gt, lte, sql, type SQL } from "drizzle-orm";
import type { Database } from "@/platform/db";
import type { LockedTransaction } from "@/platform/db/instance-lock";
import { ownerProfile, sessions } from "@/platform/db/schema";
import {
  ABSOLUTE_LIMIT_HOURS,
  createSessionToken,
  hashSessionToken,
  IDLE_LIMIT_HOURS,
  LAST_USE_STEP_HOURS,
} from "../domain/session";

const hours = (count: number): SQL => sql`make_interval(hours => ${count})`;
/** The database looks for the hash in its index. The time this takes tells nothing about a token. */
const isSessionOf = (token: string): SQL => eq(sessions.tokenHash, hashSessionToken(token));
/** Every time comes from the database, so that a wrong clock of `web` extends no session. */
const isAlive = () =>
  and(
    gt(sessions.lastSeenAt, sql`now() - ${hours(IDLE_LIMIT_HOURS)}`),
    gt(sessions.absoluteExpiresAt, sql`now()`),
  );

/**
 * Whether the token belongs to a session that has not ended, and the owner is still the account that
 * signed in. After a change of `OWNER_GITHUB_ID` the sessions of the previous owner are refused.
 *
 * Use extends the idle limit. That is an update, so it cannot bring back a session that was deleted
 * in the meantime, and only one of several requests at the same time writes.
 */
export async function isSessionActive(
  db: Database,
  token: string,
  ownerGithubId: number,
): Promise<boolean> {
  const isUseDue = lte(sessions.lastSeenAt, sql`now() - ${hours(LAST_USE_STEP_HOURS)}`);
  const [session] = await db
    .select({ isUseDue: sql<boolean>`${isUseDue}` })
    .from(sessions)
    .innerJoin(ownerProfile, eq(ownerProfile.githubUserId, ownerGithubId))
    .where(and(isSessionOf(token), isAlive()));
  if (!session) return false;
  if (session.isUseDue) {
    await db
      .update(sessions)
      .set({ lastSeenAt: sql`now()` })
      .where(and(isSessionOf(token), isAlive(), isUseDue));
  }
  return true;
}

/**
 * Stores a new session and returns its token, which exists only in the cookie from then on. Ends the
 * previous session of the same browser, if its cookie holds one.
 *
 * The transaction holds the lock on `instance_state`, so "Delete all data" cannot miss the session. The
 * sign-in also writes the owner's profile in it, and all of it counts or nothing (ADR-0007).
 */
export async function createSession(
  tx: LockedTransaction,
  previousToken?: string,
): Promise<string> {
  if (previousToken !== undefined) await tx.delete(sessions).where(isSessionOf(previousToken));
  const token = createSessionToken();
  await tx.insert(sessions).values({
    tokenHash: hashSessionToken(token),
    absoluteExpiresAt: sql`now() + ${hours(ABSOLUTE_LIMIT_HOURS)}`,
  });
  return token;
}

/** Ends one session. One that has already ended is no error. */
export async function endSession(db: Pick<Database, "delete">, token: string): Promise<void> {
  await db.delete(sessions).where(isSessionOf(token));
}

/** Ends every session, also the one in use. Its lock waits for every sign-in that has begun (R-046). */
export async function endAllSessions(tx: LockedTransaction<"update">): Promise<void> {
  await tx.delete(sessions);
}
