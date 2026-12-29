import "server-only";
import { eq, sql } from "drizzle-orm";
import { z } from "zod";
import { queueAppSync } from "@/features/sync/application";
import type { Database } from "@/platform/db";
import { writeWithLock, type WriteResult } from "@/platform/db/instance-lock";
import { apps } from "@/platform/db/schema";
import type { Jobs } from "@/platform/jobs";

export type VisibilityChange = {
  readonly appId: string;
  /** Read before the last check of the session. */
  readonly generation: number;
} & (
  | { readonly visibility: "hidden" }
  | {
      readonly visibility: "visible";
      /** Has to be started before, because its start needs connections of its own. */
      readonly jobs: Pick<Jobs, "send">;
    }
);

const isId = (text: string): boolean => z.uuid().safeParse(text).success;

/**
 * Hides or unhides an app (ADR-0007). The value is `false` if there is no such app. The same change again
 * does nothing, so a request that is sent twice queues one sync.
 */
export async function changeVisibility(
  db: Database,
  { appId, generation, ...change }: VisibilityChange,
): Promise<WriteResult<boolean>> {
  return writeWithLock(db, { lock: "key share", generation }, async (transaction) => {
    if (!isId(appId)) return false;
    const { visibility } = change;
    const thisApp = eq(apps.id, appId);
    // A sync that stores its result, or another change, is over before the row is read. Whatever only needs
    // the app to stay, such as the start of a run, waits for a hide too, and then does not find the app.
    // Nothing is locked after a hide has the row, so it cannot be part of a deadlock.
    const [app] = await transaction
      .select({ visibility: apps.visibility })
      .from(apps)
      .where(thisApp)
      .for(visibility === "hidden" ? "update" : "no key update");
    if (!app) return false;
    if (app.visibility === visibility) return true;

    if (change.visibility === "hidden") {
      // With the new number, a sync that runs is discarded, also if the app is visible again before it ends.
      const syncGeneration = sql`${apps.syncGeneration} + 1`;
      const hiddenAt = sql`clock_timestamp()`;
      await transaction.update(apps).set({ visibility, hiddenAt, syncGeneration }).where(thisApp);
      return true;
    }
    // Due as well, so that the tick makes up for a sync that is lost.
    const nextSyncAt = sql`clock_timestamp()`;
    await transaction.update(apps).set({ visibility, hiddenAt: null, nextSyncAt }).where(thisApp);
    // Jobs come last (plan.md §4.2).
    await queueAppSync(transaction, { appId, jobs: change.jobs });
    return true;
  });
}
