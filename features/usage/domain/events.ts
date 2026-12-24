import { z } from "zod";

/*
 * The nine events of R-042 with exactly their fields. A field is a number, a fixed code or the internal ID
 * of an app. Never add one for a text, a name or an ID from GitHub: an event stays after "Purge", and it
 * must not tell which repository it was about (ADR-0007).
 */

const count = z.int().min(0);
const appId = z.uuid();
/** The two limits of GitHub (ADR-0005). */
const resource = z.enum(["rest", "graphql"]);
/** What starts a run (`sync_runs.trigger`). `events.test.ts` compares these codes with the database. */
const trigger = z.enum(["scheduled", "manual", "webhook", "import"]);
/** Why a sync failed (`apps.last_error_code`). */
const reason = z.enum([
  "access_revoked",
  "connection_error",
  "github_unavailable",
  "github_error",
  "rate_limited",
  "timeout",
  "invalid_response",
  "worker_stopped",
  "internal_error",
]);

/** One strict schema per event: an unknown field refuses the event. */
export const USAGE_EVENT_FIELDS = {
  session_started: z.strictObject({}),
  github_connected: z.strictObject({}),
  import_completed: z.strictObject({ repoCount: count, failedCount: count, durationMs: count }),
  // The browser sends this one and `inbox_item_opened`. Their limits are those of the contract.
  overview_viewed: z.strictObject({ appCount: count.max(100_000), renderMs: count.max(600_000) }),
  sync_completed: z.strictObject({ appId, trigger, durationMs: count }),
  sync_failed: z.strictObject({ appId, trigger, durationMs: count, reason }),
  inbox_item_opened: z.strictObject({ appId, kind: z.enum(["issue", "pull_request"]) }),
  rate_limit_sampled: z.strictObject({ resource, remaining: count, limit: count }),
  rate_limit_hit: z.strictObject({ resource, kind: z.enum(["primary", "secondary"]) }),
};

type FieldsByName = typeof USAGE_EVENT_FIELDS;
export type UsageEventName = keyof FieldsByName;

/** An event as its producer gives it. Text that is not a fixed code does not compile. */
export type UsageEvent = {
  [N in UsageEventName]: { readonly name: N; readonly fields: z.output<FieldsByName[N]> };
}[UsageEventName];

/** An event as `usage_events` stores it. */
export interface UsageEventRow {
  readonly event: UsageEventName;
  /** Has its own column, which becomes empty with the app. In `fields` it would outlive the app. */
  readonly appId: string | null;
  readonly fields: Readonly<Record<string, string | number>>;
}

const NAMES = Object.keys(USAGE_EVENT_FIELDS) as UsageEventName[];
const envelope = z.strictObject({ name: z.enum(NAMES), fields: z.unknown() });

/**
 * Checks an event at run time too, because a value from outside can carry more than its type says.
 * `undefined` refuses it. The reason is left out on purpose: it would repeat the text.
 */
export function parseUsageEvent(event: unknown): UsageEventRow | undefined {
  const outer = envelope.safeParse(event);
  if (!outer.success) return undefined;
  const { name } = outer.data;
  const inner = USAGE_EVENT_FIELDS[name].safeParse(outer.data.fields);
  if (!inner.success) return undefined;
  return usageEventRow(name, inner.data);
}

/** The row of an event whose fields were checked with its schema. */
export function usageEventRow(
  event: UsageEvent["name"],
  checked: UsageEvent["fields"],
): UsageEventRow {
  const { appId: app, ...fields }: Record<string, string | number> = checked;
  return { event, appId: typeof app === "string" ? app : null, fields: withColumnNames(fields) };
}

const named = z.looseObject({ name: z.enum(NAMES) });

/** For the log line about a refused event. A name that is none of the nine could hold anything. */
export const usageEventNameOf = (event: unknown): UsageEventName | "unknown" =>
  named.safeParse(event).data?.name ?? "unknown";

/** R-042 names the stored fields as columns are named: `durationMs` becomes `duration_ms`. */
const withColumnNames = <V>(fields: Readonly<Record<string, V>>): Record<string, V> =>
  Object.fromEntries(
    Object.entries(fields).map(([name, value]) => [
      name.replace(/[A-Z]/g, (letter) => `_${letter.toLowerCase()}`),
      value,
    ]),
  );
