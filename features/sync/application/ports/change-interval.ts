import "server-only";
import { asc, eq, sql } from "drizzle-orm";
import type { LockedTransaction } from "@/platform/db/instance-lock";
import { apps } from "@/platform/db/schema";
import type { components } from "@/platform/http/api-types.gen";
import { dueAfterChange } from "../../domain/slots";

/**
 * Recalculates the due times of all apps for a new interval, inside the caller's transaction, which
 * stores the interval itself, before this call. Returns the number of apps that got a new time.
 */
type ChangeSyncInterval = (
  tx: LockedTransaction<"no key update">,
  input: { readonly minutes: components["schemas"]["Settings"]["syncIntervalMinutes"] },
) => Promise<number>;

export const changeSyncInterval: ChangeSyncInterval = async (tx, { minutes }) => {
  // In the order of plan.md §4.2. A tick or the result of a sync that has one of these rows ends first.
  const { id, syncSlot, nextSyncAt, lastAttemptAt, lastSyncedAt, consecutiveFailures } = apps;
  const rows = await tx
    .select({ id, syncSlot, nextSyncAt, lastAttemptAt, lastSyncedAt, consecutiveFailures })
    .from(apps)
    .orderBy(asc(id))
    .for("no key update");
  const { rows: clock } = await tx.execute<{ ms: number }>(
    sql`select floor(extract(epoch from clock_timestamp()) * 1000)::double precision as ms`,
  );
  const now = new Date(Number(clock[0]?.ms));
  const changed = rows
    .map((app) => {
      const startedAt = app.lastAttemptAt ?? app.lastSyncedAt;
      const due = dueAfterChange({ ...app, startedAt }, { intervalMinutes: minutes, now });
      return { id: app.id, before: app.nextSyncAt, due };
    })
    .filter(({ before, due }) => before.getTime() !== due.getTime());
  for (const app of changed) {
    await tx.update(apps).set({ nextSyncAt: app.due }).where(eq(id, app.id));
  }
  return changed.length;
};
