import "server-only";
import { requireOwner } from "@/features/auth/application/require-owner";
import { webOwnerCheck } from "@/features/auth/infrastructure/owner-check";
import type { startSyncRun } from "@/features/sync/application";
import { createSyncRuns } from "@/features/sync/application/runs";
import { runStore } from "@/features/sync/infrastructure/runs";
import { getWebDatabase } from "@/platform/db";
import {
  readInstanceState,
  writeWithLock,
  type LockedTransaction,
} from "@/platform/db/instance-lock";
import { success } from "@/platform/http/respond";
import { JOBS } from "@/platform/jobs";
import { webJobs } from "./web-jobs";

export const syncRuns = createSyncRuns(runStore);

/**
 * Starts a run and queues its jobs, all or nothing, and answers with the run, also if it was active before.
 * `null` if `start` finds nothing to do, or if a deletion of all data was faster: then there is nothing left.
 */
export async function startRun(
  headers: Headers,
  start: (tx: LockedTransaction) => ReturnType<typeof startSyncRun>,
): Promise<Response | null> {
  const db = getWebDatabase();
  const { dataGeneration: generation } = await readInstanceState(db);
  // Again, because the sender decides how long the body takes after the check of the kit. A deletion of all
  // data in between ended the session, and a later one changes the generation.
  await requireOwner(headers.get("cookie"), webOwnerCheck());
  const jobs = await webJobs(db);

  const written = await writeWithLock(db, { lock: "key share", generation }, async (tx) => {
    const started = await start(tx);
    if (!started) return null;
    const found = await syncRuns.read(tx, started.runId);
    const priority = found?.run.kind === "import" ? "import" : "manual";
    // Last, and in the order of the app IDs (plan.md §4.2).
    for (const appId of started.appIds) {
      await jobs.send(tx, JOBS.appSync, { appId }, { priority });
    }
    return found;
  });
  if (written.outcome === "refused" || !written.value) return null;
  const { run, serverTime } = written.value;
  const location = `/api/v1/sync-runs/${run.id}`;
  return success(run, { serverTime }, { status: 202, headers: { Location: location } });
}
