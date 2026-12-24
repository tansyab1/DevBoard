/**
 * Every value that a metric label may have (architecture §8). A label never holds a name, a path, an
 * ID or a text from outside.
 */

/** What started a sync (ADR-0004, queues `app-sync-scheduled` and `app-sync`). */
export const SYNC_TRIGGERS = ["scheduled", "manual", "webhook", "import", "unhide"] as const;

/** The queues of ADR-0004. */
export const QUEUES = [
  "schedule-tick",
  "installation-reconcile",
  "app-sync-scheduled",
  "app-sync",
  "app-enrich",
  "star-backfill",
  "daily-snapshot",
  "maintenance",
] as const;

/** GitHub's two limits. */
export const RATE_LIMIT_RESOURCES = ["rest", "graphql"] as const;

/** `none` is a request without a valid answer: a network error or a timeout. */
export const STATUS_CLASSES = ["2xx", "3xx", "4xx", "5xx", "none"] as const;

export type SyncTrigger = (typeof SYNC_TRIGGERS)[number];
export type QueueName = (typeof QUEUES)[number];
export type RateLimitResource = (typeof RATE_LIMIT_RESOURCES)[number];
export type StatusClass = (typeof STATUS_CLASSES)[number];

/** The class of an HTTP status, or `none` without an answer. */
export function statusClass(status: number | null): StatusClass {
  if (status === null) return "none";
  return STATUS_CLASSES.find((name) => name === `${String(Math.floor(status / 100))}xx`) ?? "none";
}
