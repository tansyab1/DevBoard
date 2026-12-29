import { sql } from "drizzle-orm";
import { createResultWriter } from "@/features/sync/application/record-result";
import { createSyncRuns } from "@/features/sync/application/runs";
import { createAppSync } from "@/features/sync/application/sync-app";
import { runStore } from "@/features/sync/infrastructure/runs";
import {
  lockApp,
  readOpenItems,
  readSyncStart,
  storeSync,
} from "@/features/sync/infrastructure/store";
import type { Database } from "@/platform/db";
import { JOBS, purposeOf, type SharedPurpose } from "@/platform/jobs";
import type { WorkerContext } from "../context";
import type { MakeHandlers } from "./make-handler";

/** Syncs one app. Scheduled syncs have a queue of their own, and the work is the same (ADR-0004). */
export const appSync: MakeHandlers = (context) => [
  JOBS.appSyncScheduled.handledBy(({ appId }, { signal, write }) =>
    syncWith(context)({ appId, purpose: "scheduled", signal, write }),
  ),
  JOBS.appSync.handledBy(async ({ appId }, { jobId, signal, write }) => {
    const purpose = await readPurpose(context.database, jobId);
    await syncWith(context)({ appId, purpose, signal, write });
  }),
];

const syncWith = ({ database, gateway, jobs, log, clock }: WorkerContext) =>
  createAppSync({
    ...{ database, gateway, jobs, log, clock },
    store: { readSyncStart, readOpenItems, storeSync },
    results: createResultWriter(lockApp),
    runs: createSyncRuns(runStore),
  });

/**
 * What asked for the sync, from the priority of the job itself: the payload has only the ID of the app. It is
 * read once, at the start. No request can raise the priority of a job that runs.
 */
async function readPurpose(database: Database, jobId: string): Promise<SharedPurpose> {
  const { rows } = await database.execute<{ priority: number }>(sql`
    select priority from pgboss.job where name = ${JOBS.appSync.queue} and id = ${jobId}::uuid`);
  return purposeOf(rows[0]?.priority ?? 0);
}
