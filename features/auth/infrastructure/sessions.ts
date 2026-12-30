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
  type CheckedOwner,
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
 * Whether the token belongs to a session that has not ended, and the account that signed in last is still
 * the one of `OWNER_GITHUB_ID`. This refuses the sessions of a previous owner until the new one signs in.
 * From then on they are gone, because `createSession()` deletes them.
 *
 * Use extends the idle limit. That is an update, so it cannot bring back a session that was deleted
 * in the meantime, and only one of several requests at the same time writes.
 */
export async function isSessionActive(
  db: Pick<Database, "select" | "update">,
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
 * Signs `owner` in: stores the profile and a new session, and returns the token, which exists only in the
 * cookie from then on. Ends the previous session of the same browser, if its cookie holds one.
 *
 * A session does not say whose it is. So if the stored profile is of another account, or there is none,
 * this ends every session first: none of them may count for the new owner. The type of `owner` proves
 * that `checkOwner()` has compared the account with `OWNER_GITHUB_ID`.
 *
 * The transaction holds the lock on `instance_state`, so "Delete all data" cannot miss the session, and
 * all of this counts or nothing (ADR-0007).
 */
export async function createSession(
  tx: LockedTransaction,
  owner: CheckedOwner,
  previousToken?: string,
): Promise<string> {
  const { githubUserId, login, displayName, avatarUrl } = owner;
  const profile = { githubUserId, login, displayName, avatarUrl };
  // Of two sign-ins at the same time, the second waits here and then sees the row of the first.
  const [stored] = await tx
    .insert(ownerProfile)
    .values(profile)
    .onConflictDoUpdate({ target: ownerProfile.onlyRow, set: profile })
    .returning({
      isSameOwner: sql<boolean>`old.github_user_id is not distinct from ${githubUserId}`,
    });
  if (!stored?.isSameOwner) await tx.delete(sessions);
  if (previousToken !== undefined) await tx.delete(sessions).where(isSessionOf(previousToken));
  const token = createSessionToken();
  await tx.insert(sessions).values({
    tokenHash: hashSessionToken(token),
    absoluteExpiresAt: sql`now() + ${hours(ABSOLUTE_LIMIT_HOURS)}`,
  });
  return token;
}

/** Ends one session. False if it had already ended, so that of several calls only one is true. */
export async function endSession(db: Pick<Database, "delete">, token: string): Promise<boolean> {
  const ended = await db
    .delete(sessions)
    .where(isSessionOf(token))
    .returning({ createdAt: sessions.createdAt });
  return ended.length > 0;
}

/** Ends every session, also the one in use. Its lock waits for every sign-in that has begun (R-046). */
export async function endAllSessions(tx: LockedTransaction<"update">): Promise<void> {
  await tx.delete(sessions);
}
