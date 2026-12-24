import "server-only";
import type { Database } from "@/platform/db";
import { writeWithLock } from "@/platform/db/instance-lock";
import { errorCode } from "@/platform/db/migration-error";
import { usageEvents } from "@/platform/db/schema";
import type { UsageEventRow } from "../domain/events";

/** The app does not exist (any more). `app_id` is the only reference of the table. */
const FOREIGN_KEY_VIOLATION = "23503";

/**
 * Stores one event in a transaction of its own, after the action (plan.md §4.2). `false` if all data was
 * deleted since the work with this `generation` started, or if the app is gone: then nothing is stored.
 * Throws if the database fails.
 */
export async function storeUsageEvent(
  db: Database,
  { generation, row }: { readonly generation: number; readonly row: UsageEventRow },
): Promise<boolean> {
  try {
    const { outcome } = await writeWithLock(db, { lock: "key share", generation }, (tx) =>
      tx.insert(usageEvents).values(row),
    );
    return outcome === "written";
  } catch (error) {
    if (errorCode(error) === FOREIGN_KEY_VIOLATION) return false;
    throw error;
  }
}
