import type { ConstructorOptions, QueueOptions } from "pg-boss";
import type { JobSettings } from "./define-job";

export type JobProcess = "web" | "worker";

const DAY_SECONDS = 86_400;
/** pg-boss cleans up once a day by default, so a job of one day could stay for almost two. */
const CLEAN_UP_SECONDS = 3_600;

/**
 * The migrations own the schema. Warnings, statistics and instance records would store texts that we do not
 * choose, and the runtime role may not write them (ADR-0004). Only the one `worker` cleans up and schedules.
 */
export function bossSettings(process: JobProcess): Omit<ConstructorOptions, "db"> {
  const isWorker = process === "worker";
  return {
    migrate: false,
    createSchema: false,
    persistWarnings: false,
    persistQueueStats: false,
    registerInstance: false,
    reindex: false,
    supervise: isWorker,
    schedule: isWorker,
    ...(isWorker && { maintenanceIntervalSeconds: CLEAN_UP_SECONDS }),
  };
}

/** Finished and waiting jobs leave after a day (ADR-0004). */
export const RETENTION = { deleteAfterSeconds: DAY_SECONDS, retentionSeconds: DAY_SECONDS };

/** What may change on an existing queue. Its policy may not. There is no dead-letter queue. */
export function queueSettings(job: JobSettings): QueueOptions {
  const { retryLimit, retryDelaySeconds: retryDelay, expireInSeconds } = job;
  return { retryLimit, retryDelay, expireInSeconds, ...RETENTION };
}
