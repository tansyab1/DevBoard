import "server-only";
import { and, eq, sql } from "drizzle-orm";
import { z } from "zod";
import type { Database } from "@/platform/db";
import {
  type LockedTransaction,
  writeWithLock,
  type WriteResult,
} from "@/platform/db/instance-lock";
import { activityItems, apps, inboxDismissals } from "@/platform/db/schema";

export interface Dismissal {
  readonly itemId: string;
  /** Read before the last check of the session. */
  readonly generation: number;
}

/**
 * Hides the item from the inbox until it has new activity (R-029). The value is `false` without such an item
 * in a visible app.
 */
export const dismiss = (db: Database, dismissal: Dismissal) =>
  change(db, dismissal, async (transaction, { id, lastActivityAt }) => {
    const values = {
      dismissedAt: sql`clock_timestamp()`,
      // The newest activity that is stored now. A sync can have stored it after the page of the owner had loaded.
      // Then the owner has not seen it, and only yet newer activity brings the item back.
      activityMarker: sql`${lastActivityAt}::timestamptz`,
    };
    await transaction
      .insert(inboxDismissals)
      .values({ itemId: id, ...values })
      .onConflictDoUpdate({ target: inboxDismissals.itemId, set: values });
  });

/** Brings it back at once. An item that is not dismissed stays as it is. */
export const restore = (db: Database, dismissal: Dismissal) =>
  change(db, dismissal, async (transaction, { id }) => {
    await transaction.delete(inboxDismissals).where(eq(inboxDismissals.itemId, id));
  });

interface Item {
  readonly id: string;
  /** As text: a `Date` has no microseconds, and the item would seem to have newer activity. */
  readonly lastActivityAt: string;
}

async function change(
  db: Database,
  { itemId, generation }: Dismissal,
  write: (transaction: LockedTransaction, item: Item) => Promise<void>,
): Promise<WriteResult<boolean>> {
  return writeWithLock(db, { lock: "key share", generation }, async (transaction) => {
    if (!z.guid().safeParse(itemId).success) return false;
    // A purge can delete the item meanwhile, and this lock waits for it. A sync does not wait: it only
    // changes the item, and activity that it stores after this counts as new.
    const [item] = await transaction
      .select({
        id: activityItems.id,
        lastActivityAt: sql<string>`${activityItems.lastActivityAt}::text`,
      })
      .from(activityItems)
      .innerJoin(apps, and(eq(apps.id, activityItems.appId), eq(apps.visibility, "visible")))
      .where(eq(activityItems.id, itemId))
      .for("key share", { of: activityItems });
    if (!item) return false;
    await write(transaction, item);
    return true;
  });
}
