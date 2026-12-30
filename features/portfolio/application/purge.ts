import "server-only";
import { eq, sql } from "drizzle-orm";
import { z } from "zod";
import type { Database } from "@/platform/db";
import {
  readInstanceState,
  writeWithLock,
  type LockedTransaction,
  type WriteResult,
} from "@/platform/db/instance-lock";
import { describeError } from "@/platform/db/migration-error";
import { apps, excludedRepositories } from "@/platform/db/schema";
import { ProblemError } from "@/platform/http/problem";
import type { Logger } from "@/platform/logging";
import { recordSecurityEvent } from "@/platform/logging/security-events";
import { deleteAppData, deleteUnusedPeople } from "./ports/delete-app-data";

/** The whole transaction, with its wait for the lock (ADR-0007). The browser waits for 15 seconds. */
const LIMIT_MS = 5_000;
const CLEAN_UP_TRIES = 5;

export interface PurgeRequest {
  /** Any text. */
  readonly appId: string;
  readonly requestId: string;
}

export interface PurgeParts {
  readonly db: Database;
  /** Throws a `ProblemError` if the session of the request has ended. */
  readonly checkOwner: (tx: LockedTransaction) => Promise<void>;
}

type Transaction = LockedTransaction<"no key update">;

/**
 * Deletes all data of a hidden app for good. Only the ID of its repository stays, so that it is not imported
 * again (R-008). Once this returns, it has committed; then `cleanUpPeople()` is due.
 *
 * Throws a `ProblemError` otherwise. With each code but `result_unknown`, everything is as it was. It records
 * one event for a purge that has happened or failed, and none for a refused one.
 */
export async function purgeApp(
  { appId, requestId }: PurgeRequest,
  { db, checkOwner }: PurgeParts,
): Promise<void> {
  const event = { action: "purge", appId, requestId } as const;
  // A failure says that nothing was changed only between these two. Before the app was read, this can be the
  // repeat of a purge that has committed. From the end of the last statement on, the COMMIT can be done.
  const progress = { hasSeenApp: false, isCommitting: false };
  let written: WriteResult<void>;
  try {
    const { dataGeneration: generation } = await readInstanceState(db);
    written = await writeWithLock(db, { lock: "no key update", generation }, async (tx) => {
      await limitTime(tx);
      // The session can have ended during the wait for the lock, and nobody can undo a purge.
      await checkOwner(tx);
      const app = await lockHiddenApp(tx, appId);
      progress.hasSeenApp = true;
      await excludeAndDelete(tx, app);
      progress.isCommitting = true;
    });
  } catch (error) {
    if (error instanceof ProblemError) throw error;
    recordSecurityEvent({ ...event, result: "failed" });
    const isUndone = progress.hasSeenApp && !progress.isCommitting;
    const code = isUndone ? "rolled_back" : "result_unknown";
    throw new ProblemError(code, { cause: error });
  }
  // "Delete all data" has ended every session too.
  if (written.outcome === "refused") throw new ProblemError("unauthenticated");
  recordSecurityEvent({ ...event, result: "success" });
}

/** The pool allows 10 seconds. This leaves what the wait for the lock has not used of the 5. */
async function limitTime(tx: Transaction): Promise<void> {
  // A running limit keeps its old end when only its length changes, so it is switched off first.
  await tx.execute(sql`set local transaction_timeout = 0`);
  await tx.execute(sql`
    select set_config('transaction_timeout', greatest(1, ${LIMIT_MS}::int
      - extract(epoch from clock_timestamp() - transaction_timestamp()) * 1000)::int::text, true)`);
}

interface HiddenApp {
  readonly appId: string;
  readonly githubRepoId: number;
}

/**
 * Locks in the order of plan.md §4.2: `instance_state` (by the caller), the app, then the rest. A sync, a
 * refresh, a hide or an unhide that has the app ends first.
 */
async function lockHiddenApp(tx: Transaction, appId: string): Promise<HiddenApp> {
  if (!z.uuid().safeParse(appId).success) throw new ProblemError("not_found");
  const [app] = await tx
    .select({ githubRepoId: apps.githubRepoId, visibility: apps.visibility })
    .from(apps)
    .where(eq(apps.id, appId))
    .for("update");
  if (!app) throw new ProblemError("not_found");
  if (app.visibility === "visible") throw new ProblemError("app_visible");
  return { appId, githubRepoId: app.githubRepoId };
}

/** The exclusion comes with the deletion, so a reconcile that waits for `instance_state` finds it. */
async function excludeAndDelete(
  tx: Transaction,
  { appId, githubRepoId }: HiddenApp,
): Promise<void> {
  await tx.insert(excludedRepositories).values({ githubRepoId }).onConflictDoNothing();
  await deleteAppData(tx, { appId });
}

/**
 * Deletes the people that nobody needs any more, after a purge has been answered. Never throws: if every try
 * fails, the purge is still a success, and `installation-reconcile` repeats the clean-up (ADR-0007).
 */
export async function cleanUpPeople(db: Database, log: Pick<Logger, "error">): Promise<void> {
  let reason = "";
  for (let tries = 0; tries < CLEAN_UP_TRIES; tries++) {
    try {
      await deleteUnusedPeople(db);
      return;
    } catch (error) {
      // Only the code, because the statement and its details are not for the log.
      reason = describeError(error);
    }
  }
  log.error("unused people were not deleted", { reason });
}
