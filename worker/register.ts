import { readInstanceState, writeWithLock } from "@/platform/db/instance-lock";
import { instanceState } from "@/platform/db/schema";
import { JOBS, SCHEDULES, type JobHandler } from "@/platform/jobs";
import type { StartPart, WorkerContext } from "./context";
import { appEnrich } from "./handlers/app-enrich";
import { appSync } from "./handlers/app-sync";
import { dailySnapshot } from "./handlers/daily-snapshot";
import { installationReconcile } from "./handlers/installation-reconcile";
import { maintenance } from "./handlers/maintenance";
import { starBackfill } from "./handlers/star-backfill";
import { tick } from "./handlers/tick";

/** One handler per queue of ADR-0004. Later tasks replace the files, not this list. */
const handlersOf = (context: WorkerContext): readonly JobHandler[] => [
  tick(context),
  installationReconcile(context),
  ...appSync(context),
  appEnrich(context),
  starBackfill(context),
  dailySnapshot(context),
  maintenance(context),
];

/**
 * Called once, when every queue exists and the heartbeat runs. The caller stops pg-boss itself, so there
 * is nothing left to stop here.
 */
export const registerQueues: StartPart = async (context) => {
  const { jobs, database } = context;
  for (const handler of handlersOf(context)) await jobs.work(handler);

  await jobs.schedule(JOBS.scheduleTick, SCHEDULES["schedule-tick"]);
  await jobs.schedule(JOBS.dailySnapshot, SCHEDULES["daily-snapshot"]);
  await jobs.schedule(JOBS.maintenance, SCHEDULES.maintenance);
  await scheduleReconcile(context);

  // ADR-0004: at once when the worker starts. While the instance is unconfigured, nothing can be due.
  const { dataGeneration } = await readInstanceState(database);
  await writeWithLock(database, { lock: "key share", generation: dataGeneration }, (transaction) =>
    jobs.send(transaction, JOBS.scheduleTick, null),
  );
  return () => {};
};

/** Every sync interval. The setting allows 5, 10 and 15 minutes, which all divide an hour. */
async function scheduleReconcile({ jobs, database }: WorkerContext): Promise<void> {
  const [settings] = await database
    .select({ minutes: instanceState.syncIntervalMinutes })
    .from(instanceState);
  if (!settings) throw new Error("The table instance_state has no row.");
  await jobs.schedule(JOBS.installationReconcile, `*/${settings.minutes} * * * *`);
}
