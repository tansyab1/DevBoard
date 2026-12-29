import "server-only";
import { and, eq, inArray, notExists } from "drizzle-orm";
import type { Database } from "@/platform/db";
import type { LockedTransaction } from "@/platform/db/instance-lock";
import {
  activityItems,
  appContributors,
  apps,
  githubUsers,
  grantedRepositories,
} from "@/platform/db/schema";

/**
 * Deletes all data of one app inside the caller's transaction. It writes no exclusion, and does not look at
 * the visibility: a purge does both before. `true` only if the app was deleted.
 *
 * The order of the locks is that of plan.md §4.2: `instance_state` first, which the type of the transaction
 * proves, then the row of the app, then its children. Whoever writes a child has the row of the app before, so
 * a late write is either over, and deleted here, or waits and then finds no app. Use one
 * transaction for each app, because a writer may take 10 seconds at most and an uninstall deletes every app.
 * The people of the app stay until `deleteUnusedPeople()`.
 */
type DeleteAppData = (
  tx: LockedTransaction<"no key update">,
  input: { readonly appId: string },
) => Promise<boolean>;

export const deleteAppData: DeleteAppData = async (tx, { appId }) => {
  const thisApp = eq(apps.id, appId);
  const [app] = await tx
    .select({ githubRepoId: apps.githubRepoId })
    .from(apps)
    .where(thisApp)
    .for("update");
  if (!app) return false;
  // No child of the app: it belongs to the grant, and holds the name.
  await tx
    .delete(grantedRepositories)
    .where(eq(grantedRepositories.githubRepoId, app.githubRepoId));
  // Every child goes by cascade, and `usage_events.app_id` becomes empty (ADR-0007).
  await tx.delete(apps).where(thisApp);
  return true;
};

/**
 * Deletes the people that no row refers to. Run it after the transaction of a deletion has committed, never
 * inside: a sync of another app can start to refer to such a person at this moment, and PostgreSQL then
 * refuses the statement. So it may fail, and the caller tries again. It needs no lock of ours (plan.md §4.2),
 * because it skips everybody that a running sync holds.
 */
export async function deleteUnusedPeople(db: Pick<Database, "select" | "delete">): Promise<void> {
  const { githubUserId } = githubUsers;
  const isAuthor = db.select().from(activityItems).where(eq(activityItems.authorId, githubUserId));
  const isContributor = db
    .select()
    .from(appContributors)
    .where(eq(appContributors.githubUserId, githubUserId));
  const unused = db
    .select({ githubUserId })
    .from(githubUsers)
    .where(and(notExists(isAuthor), notExists(isContributor)))
    .for("update", { skipLocked: true });
  await db.delete(githubUsers).where(inArray(githubUserId, unused));
}
