/** The same names as `SyncErrorCode` in the API contract. */
export type SyncErrorCode =
  | "access_revoked"
  | "connection_error"
  | "github_unavailable"
  | "github_error"
  | "rate_limited"
  | "timeout"
  | "invalid_response"
  | "worker_stopped"
  | "internal_error";

export interface SyncFacts {
  readonly visibility: "visible" | "hidden";
  readonly consecutiveFailures: number;
  /** Of the last sync. A success clears it. */
  readonly lastErrorCode: SyncErrorCode | null;
  /** The start of the last stored sync, or `null` before the first one. */
  readonly lastSyncedAt: Date | null;
}

/** A row of `sync_pauses`. */
export interface Pause {
  readonly kind: "worker_stop" | "outage" | "outage_partial" | "rate_limit";
  readonly startedAt: Date;
  /** `null` while it lasts. */
  readonly endedAt: Date | null;
}

export interface SyncErrorState {
  readonly reason: SyncErrorCode | null;
}

const MAX_FAILURES = 3;
const LONG_OUTAGE_MS = 30 * 60_000;

/**
 * The sync error state of architecture §6, or `null`. It is never stored.
 *
 * `pauses` needs only the newest `outage_partial` that lasted 30 minutes. Others change nothing.
 */
export function syncErrorState(
  app: SyncFacts,
  pauses: readonly Pause[],
  now: Date,
): SyncErrorState | null {
  // First, because R-032 rule 6 gives every visible app this reason.
  if (pauses.some((pause) => isLeftBehind(app, pause, now))) {
    return { reason: "github_unavailable" };
  }
  const { consecutiveFailures, lastErrorCode } = app;
  const isError = consecutiveFailures >= MAX_FAILURES || lastErrorCode === "access_revoked";
  return isError ? { reason: lastErrorCode } : null;
}

/** Whether a long partial outage stopped the app, and no sync has succeeded since (R-032 rule 6). */
function isLeftBehind(app: SyncFacts, pause: Pause, now: Date): boolean {
  if (app.visibility === "hidden" || pause.kind !== "outage_partial") return false;
  const longAt = pause.startedAt.getTime() + LONG_OUTAGE_MS;
  if ((pause.endedAt ?? now).getTime() < longAt) return false;
  // An app that was never synced may be newer than a pause that is over.
  if (app.lastSyncedAt === null) return pause.endedAt === null;
  return app.lastSyncedAt.getTime() < longAt;
}
