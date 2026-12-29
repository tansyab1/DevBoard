import "server-only";
import { and, eq, isNotNull, isNull, sql } from "drizzle-orm";
import type { LockedTransaction } from "@/platform/db/instance-lock";
import { apps, metricSnapshots, starBackfills } from "@/platform/db/schema";
import { JOBS, type Jobs } from "@/platform/jobs";

/** Writes the current numbers of the app for this day, if the day has none yet. */
export async function insertSnapshot(
  tx: LockedTransaction,
  { appId, day }: { readonly appId: string; readonly day: string },
): Promise<boolean> {
  const [numbers] = await tx
    .select({
      stars: apps.stars,
      forks: apps.forks,
      openIssues: apps.openIssues,
      contributors: apps.contributors,
    })
    .from(apps)
    .where(eq(apps.id, appId));
  if (!numbers) return false;
  const written = await tx
    .insert(metricSnapshots)
    .values({ appId, day, ...numbers })
    .onConflictDoNothing()
    .returning({ day: metricSnapshots.day });
  return written.length > 0;
}

/**
 * The first snapshot of an app, its row for the star backfill with the same star total, and the job
 * (ADR-0005, "How the backfill works"). The row is there from then on, so this happens once per app, also
 * after a sync that was discarded or killed, and with two first syncs at the same time.
 */
export async function insertStart(
  tx: LockedTransaction,
  { appId, jobs }: { readonly appId: string; readonly jobs: Pick<Jobs, "send"> },
): Promise<boolean> {
  const [found] = await tx
    .select({ stars: apps.stars, day: sql<string>`(now() at time zone 'utc')::date::text` })
    .from(apps)
    .leftJoin(starBackfills, eq(starBackfills.appId, apps.id))
    .where(and(eq(apps.id, appId), isNotNull(apps.stars), isNull(starBackfills.appId)));
  if (!found || found.stars === null) return false;
  const { stars, day } = found;
  // Without a star there is no history to read.
  const status = stars === 0 ? "complete" : "pending";
  const [row] = await tx
    .insert(starBackfills)
    .values({ appId, status, totalAtStart: stars })
    .onConflictDoNothing()
    .returning({ status: starBackfills.status });
  if (!row) return false;
  await insertSnapshot(tx, { appId, day });
  if (row.status === "pending") await jobs.send(tx, JOBS.starBackfill, { appId });
  return true;
}
