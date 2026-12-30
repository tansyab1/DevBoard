import "server-only";
import { eq } from "drizzle-orm";
import type { LockedTransaction } from "@/platform/db/instance-lock";
import { apps, starBackfills } from "@/platform/db/schema";
import { JOBS, type Jobs } from "@/platform/jobs";
import { needsBackfill } from "../../domain/stars";
import { insertStart } from "../snapshots";

/**
 * Called after each daily full pass, inside the transaction that ends the sync. Queues the star backfill of the
 * app if it is missing, has not ended or has failed, or if its total check has to be repeated (ADR-0005). `true`
 * only if a job was queued: one that waits already is enough.
 */
type QueueStarBackfill = (
  tx: LockedTransaction,
  input: { readonly appId: string; readonly jobs: Pick<Jobs, "send"> },
) => Promise<boolean>;

export const queueStarBackfill: QueueStarBackfill = async (tx, { appId, jobs }) => {
  const [found] = await tx
    .select({ state: starBackfills, stars: apps.stars })
    .from(starBackfills)
    .innerJoin(apps, eq(apps.id, starBackfills.appId))
    .where(eq(starBackfills.appId, appId));
  if (!found) return insertStart(tx, { appId, jobs });
  if (!needsBackfill(found.state, found.stars)) return false;
  return (await jobs.send(tx, JOBS.starBackfill, { appId })) === "queued";
};
