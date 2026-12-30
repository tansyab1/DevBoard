import { writeSnapshot } from "@/features/trends/application";
import { lockForSnapshot, readAppsWithoutSnapshot } from "@/features/trends/application/snapshots";
import type { Database } from "@/platform/db";
import { readInstanceState } from "@/platform/db/instance-lock";
import { JobFailure, JOBS } from "@/platform/jobs";
import type { MakeHandler } from "./make-handler";

/**
 * One row per visible app and UTC day, with the numbers of its last sync (ADR-0004). Each app has a transaction
 * of its own, so one that fails does not stop the others. The next try finds what is missing.
 */
export const dailySnapshot: MakeHandler = ({ database, log }) =>
  JOBS.dailySnapshot.handledBy(async (_payload, { signal, write }) => {
    const { status, dataGeneration } = await readInstanceState(database);
    if (status === "unconfigured") return;
    const lock = { lock: "key share", generation: dataGeneration } as const;
    let isFailed = false;
    for (const appId of await readAppsWithoutSnapshot(database)) {
      signal.throwIfAborted();
      try {
        await write(database, lock, async (transaction) => {
          const day = await lockForSnapshot(transaction, appId);
          if (day !== null) await writeSnapshot(transaction, { appId, day });
        });
      } catch (error) {
        signal.throwIfAborted();
        isFailed = true;
        log.error("a daily snapshot was not written", { appId }, error);
      }
    }
    if (isFailed) throw new JobFailure("internal_error");
  });

/** Whether an app has no row of today, because no worker ran at 00:10 UTC (R-026). */
export const isSnapshotDue = async (database: Database): Promise<boolean> =>
  (await readAppsWithoutSnapshot(database)).length > 0;
