import "server-only";
import { Counter, Gauge, Histogram, Registry } from "@prometheus-io/client";

import {
  QUEUES,
  RATE_LIMIT_RESOURCES,
  STATUS_CLASSES,
  SYNC_TRIGGERS,
  statusClass,
  type QueueName,
  type RateLimitResource,
  type SyncTrigger,
} from "./labels";

/** The refresh of one app has a limit of 30 s (R-034), and a sync job expires after 5 min (ADR-0004). */
const SYNC_SECONDS_BUCKETS = [1, 2, 5, 10, 20, 30, 60, 120, 300];
const NOT_MODIFIED = 304;

/** The only way to change a metric. */
export interface Metrics {
  /** For `/metrics`. Holds the metrics of architecture §8 and nothing else. */
  readonly registry: Registry;
  /** A sync ended with a stored result or with a failure. */
  readonly syncEnded: (sync: {
    readonly trigger: SyncTrigger;
    readonly seconds: number;
    readonly isFailed: boolean;
  }) => void;
  /** One request to GitHub ended. `null` means that no answer came. */
  readonly githubRequestEnded: (status: number | null) => void;
  /** Share of GitHub's hourly limit that is used, from 0 to 1. */
  readonly setBudgetUsed: (resource: RateLimitResource, ratio: number) => void;
  /** Age of the oldest visible app. `null` if there is none. */
  readonly setOldestSyncAge: (seconds: number | null) => void;
  readonly setQueueDepth: (queue: QueueName, jobs: number) => void;
}

/** Types end at compile time. A value from outside must not become a label, or part of an error. */
function assertListed(label: string, list: readonly string[], value: string): void {
  if (!list.includes(value)) throw new RangeError(`Metric label ${label} has a value off its list`);
}

/** Creates the metrics in a registry of their own. Tests call it; the processes use `metrics`. */
export function createMetrics(): Metrics {
  const registry = new Registry();
  const registers = [registry];

  const duration = new Histogram({
    name: "sync_duration_seconds",
    help: "Duration of the syncs that ended, failed ones included.",
    labelNames: ["trigger"] as const,
    buckets: SYNC_SECONDS_BUCKETS,
    registers,
  });
  const failures = new Counter({
    name: "sync_failures_total",
    help: "Syncs that failed.",
    labelNames: ["trigger"] as const,
    registers,
  });
  const requests = new Counter({
    name: "github_requests_total",
    help: "Requests to GitHub by status class. none means that no answer came.",
    labelNames: ["status"] as const,
    registers,
  });
  const notModified = new Gauge({
    name: "github_not_modified_ratio",
    help: "Share of GitHub's answers that were 304, since the process started.",
    registers,
  });
  const budget = new Gauge({
    name: "github_budget_used_ratio",
    help: "Share of GitHub's hourly limit that is used.",
    labelNames: ["resource"] as const,
    registers,
  });
  const oldestAge = new Gauge({
    name: "sync_age_seconds_max",
    help: "Age of the data of the oldest visible app, without the time of pauses.",
    registers,
  });
  const queueDepth = new Gauge({
    name: "job_queue_depth",
    help: "Jobs that wait in a queue.",
    labelNames: ["queue"] as const,
    registers,
  });

  // A counter exists from the start, so a rate or an alert sees the first event too.
  for (const trigger of SYNC_TRIGGERS) {
    duration.zero({ trigger });
    failures.inc({ trigger }, 0);
  }
  for (const status of STATUS_CLASSES) requests.inc({ status }, 0);
  // A gauge has no value until it is measured. 0 would claim fresh data or an unused limit.
  notModified.remove();
  oldestAge.remove();

  let answers = 0;
  let unchanged = 0;

  return Object.freeze({
    registry,
    syncEnded({ trigger, seconds, isFailed }) {
      assertListed("trigger", SYNC_TRIGGERS, trigger);
      duration.observe({ trigger }, seconds);
      if (isFailed) failures.inc({ trigger });
    },
    githubRequestEnded(status) {
      const answer = statusClass(status);
      requests.inc({ status: answer });
      if (answer === "none") return;
      answers += 1;
      if (status === NOT_MODIFIED) unchanged += 1;
      notModified.set(unchanged / answers);
    },
    setBudgetUsed(resource, ratio) {
      assertListed("resource", RATE_LIMIT_RESOURCES, resource);
      budget.set({ resource }, ratio);
    },
    setOldestSyncAge(seconds) {
      if (seconds === null) oldestAge.remove();
      else oldestAge.set(seconds);
    },
    setQueueDepth(queue, jobs) {
      assertListed("queue", QUEUES, queue);
      queueDepth.set({ queue }, jobs);
    },
  } satisfies Metrics);
}

/** The metrics of this process. */
export const metrics = createMetrics();
