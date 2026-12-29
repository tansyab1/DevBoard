import type { Purpose } from "@/platform/github/gateway";
import type { QueueName } from "@/platform/metrics";
import { defineJob } from "./define-job";
import { internalId } from "./fields";

/* The queues of ADR-0004. A new queue or another policy needs a decision there, and a migration. */

const oneApp = { policy: "stately", payload: { appId: internalId() }, key: "appId" } as const;
const oneSync = { ...oneApp, expireInSeconds: 300, deadlineSeconds: 270, workers: 4 } as const;

/**
 * A missed day cannot be read later (ADR-0004). The text gives no numbers, so both are assumptions: 3 tries, a
 * minute apart, are more than a restart of the database takes.
 */
const SNAPSHOT_RETRIES = { retryLimit: 3, retryDelaySeconds: 60 } as const;

export const JOBS = {
  scheduleTick: defineJob({ queue: "schedule-tick", policy: "exclusive", payload: {} }),
  installationReconcile: defineJob({
    queue: "installation-reconcile",
    policy: "stately",
    payload: {},
  }),
  appSyncScheduled: defineJob({ queue: "app-sync-scheduled", ...oneSync }),
  appSync: defineJob({ queue: "app-sync", ...oneSync }),
  appEnrich: defineJob({ queue: "app-enrich", ...oneApp }),
  starBackfill: defineJob({ queue: "star-backfill", ...oneApp }),
  dailySnapshot: defineJob({
    queue: "daily-snapshot",
    policy: "exclusive",
    payload: {},
    ...SNAPSHOT_RETRIES,
  }),
  maintenance: defineJob({ queue: "maintenance", policy: "exclusive", payload: {} }),
} as const;

/** In `app-sync`, by what asked for the sync. Every other job has 0. */
export const PRIORITIES = { manual: 10, webhook: 5, import: 3 } as const;
export type JobPriority = keyof typeof PRIORITIES;

/** Which share of the budget pays for a job of this priority (ADR-0005). */
const PURPOSES = {
  manual: "manual",
  webhook: "webhook",
  import: "import",
} as const satisfies Record<JobPriority, Purpose>;
export type SharedPurpose = (typeof PURPOSES)[JobPriority];

/** The purpose of the stored priority of a job. One without a priority pays as what DevBoard started itself. */
export function purposeOf(rank: number): SharedPurpose {
  const names = Object.keys(PRIORITIES) as JobPriority[];
  const name = names.find((one) => PRIORITIES[one] === rank);
  return name ? PURPOSES[name] : "webhook";
}

/** In UTC. `installation-reconcile` runs every sync interval, which is a setting of the instance. */
export const SCHEDULES = {
  "schedule-tick": "* * * * *",
  "daily-snapshot": "10 0 * * *",
  maintenance: "30 3 * * *",
} as const satisfies Partial<Record<QueueName, string>>;
