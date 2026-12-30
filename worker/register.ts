import { readInstanceState, writeWithLock } from "@/platform/db/instance-lock";
import { instanceState } from "@/platform/db/schema";
import { JOBS, SCHEDULES, type JobDefinition, type JobHandler, type Jobs } from "@/platform/jobs";
import type { StartPart, WorkerContext } from "./context";
import { appEnrich } from "./handlers/app-enrich";
import { appSync } from "./handlers/app-sync";
import { dailySnapshot, isSnapshotDue } from "./handlers/daily-snapshot";
import { installationReconcile } from "./handlers/installation-reconcile";
import { isMaintenanceDue, maintenance } from "./handlers/maintenance";
import { starBackfill } from "./handlers/star-backfill";
import { tick, type ScheduleReconcile } from "./handlers/tick";

/** One handler per queue of ADR-0004. Later tasks replace the files, not this list. */
const handlersOf = (
  context: WorkerContext,
  scheduleReconcile: ScheduleReconcile,
): readonly JobHandler[] => [
  tick(context, scheduleReconcile),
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
  const scheduleReconcile = createReconcileSchedule(jobs);
  for (const handler of handlersOf(context, scheduleReconcile)) await jobs.work(handler);

  await jobs.schedule(JOBS.scheduleTick, SCHEDULES["schedule-tick"]);
  await jobs.schedule(JOBS.dailySnapshot, SCHEDULES["daily-snapshot"]);
  await jobs.schedule(JOBS.maintenance, SCHEDULES.maintenance);
  await scheduleReconcile(await readInterval(database));

  // ADR-0004: at once when the worker starts. While the instance is unconfigured, nothing can be due.
  await queueTick(context);
  const { dataGeneration } = await readInstanceState(database);
  await queueIfMissed(context, dataGeneration, JOBS.dailySnapshot, isSnapshotDue);
  await queueIfMissed(context, dataGeneration, JOBS.maintenance, isMaintenanceDue);
  return () => {};
};

/** Queues a tick beside the ones of the schedule. One that waits already serves this request too. */
export async function queueTick({
  jobs,
  database,
}: {
  readonly jobs: Pick<WorkerContext["jobs"], "send">;
  readonly database: WorkerContext["database"];
}): Promise<void> {
  const { dataGeneration: generation } = await readInstanceState(database);
  await writeWithLock(database, { lock: "key share", generation }, (transaction) =>
    jobs.send(transaction, JOBS.scheduleTick, null),
  );
}

/**
 * pg-boss does not make up for a scheduled time without a worker, so ADR-0004 asks for a run at the start.
 * Without the answer, the worker starts all the same: the schedule queues the next run.
 */
async function queueIfMissed(
  context: WorkerContext,
  generation: number,
  job: JobDefinition<null>,
  isDue: (database: WorkerContext["database"]) => Promise<boolean>,
): Promise<void> {
  const { jobs, database } = context;
  try {
    if (!(await isDue(database))) return;
    await writeWithLock(database, { lock: "key share", generation }, (transaction) =>
      jobs.send(transaction, job, null),
    );
  } catch (error) {
    context.log.error("a missed run was not queued", { queue: job.queue }, error);
  }
}

/**
 * The schedule of the start, and of each tick that finds another interval. The setting allows 5, 10 and 15
 * minutes, which all divide an hour.
 */
function createReconcileSchedule(jobs: Pick<Jobs, "schedule">): ScheduleReconcile {
  let applied: number | undefined;
  return async (minutes) => {
    if (minutes === applied) return;
    await jobs.schedule(JOBS.installationReconcile, `*/${minutes} * * * *`);
    applied = minutes;
  };
}

async function readInterval(database: WorkerContext["database"]): Promise<number> {
  const [settings] = await database
    .select({ minutes: instanceState.syncIntervalMinutes })
    .from(instanceState);
  if (!settings) throw new Error("The table instance_state has no row.");
  return settings.minutes;
}
