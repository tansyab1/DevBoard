import "server-only";

/** The nine events of R-042. */
type UsageEventName =
  | "session_started"
  | "github_connected"
  | "import_completed"
  | "overview_viewed"
  | "sync_completed"
  | "sync_failed"
  | "inbox_item_opened"
  | "rate_limit_sampled"
  | "rate_limit_hit";

/** The task that replaces this file gives each event its own strict fields. */
export interface UsageEvent {
  readonly name: UsageEventName;
  readonly fields: Readonly<Record<string, string | number>>;
}

/**
 * Stores one event in its own transaction, after the action. Never throws, so a refused event does
 * not break the action. `true` only if the event was stored.
 */
type RecordUsageEvent = (event: UsageEvent) => Promise<boolean>;

/** @stub T-113 stores nothing and says so. */
export const recordUsageEvent: RecordUsageEvent = () => Promise.resolve(false);
