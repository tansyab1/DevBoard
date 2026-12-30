const MINUTE_MS = 60_000;
/** After failure 1, 2, 3 and 4 in a row (ADR-0004). Later ones wait for the slot. */
const STEPS_MS: readonly number[] = [1, 2, 4, 8].map((minutes) => minutes * MINUTE_MS);

/** How a sync ended. */
export type SyncEnd =
  /** Its result is stored. */
  | { readonly kind: "succeeded" }
  /**
   * A request failed. `isAppFailure` is the one of `GatewayError`, which waits for the test of the breaker:
   * it is `true` only if GitHub answered, and `false` for a request without a repository.
   */
  | { readonly kind: "failed"; readonly isAppFailure: boolean }
  /** By an outage or by GitHub's limit. */
  | { readonly kind: "paused" }
  /** DevBoard's own budget had no room. */
  | { readonly kind: "no_room" }
  /** The connection gave no token that may be used: every `TokenError`, and `token_refused`. */
  | { readonly kind: "no_token" };

/** The new values of the app. */
export interface NextAttempt {
  readonly consecutiveFailures: number;
  readonly nextSyncAt: Date;
}

/**
 * When the app is tried again (R-032 rules 2 and 7). `null` means that the sync counts as no attempt:
 * nothing of the app changes, and it stays due.
 */
export function nextAttempt(sync: {
  /** Before this sync. */
  readonly consecutiveFailures: number;
  readonly end: SyncEnd;
  readonly endedAt: Date;
  /** The app's first slot after `endedAt`. */
  readonly nextSlot: Date;
}): NextAttempt | null {
  const { consecutiveFailures, end, endedAt, nextSlot } = sync;
  switch (end.kind) {
    case "succeeded":
      return { consecutiveFailures: 0, nextSyncAt: nextSlot };
    case "failed":
      return end.isAppFailure ? afterFailure(consecutiveFailures + 1, endedAt, nextSlot) : null;
    case "paused":
      return null;
    case "no_room":
      return { consecutiveFailures, nextSyncAt: nextSlot };
    case "no_token":
      // Approved for a token with wrong permissions (S-3). Without the slot, every tick would try again.
      // A token that GitHub refuses (401) is not the fault of the app either (question N): the gateway's
      // `token_refused` and every `TokenError` are handed over as `no_token`.
      return { consecutiveFailures, nextSyncAt: nextSlot };
  }
}

function afterFailure(consecutiveFailures: number, endedAt: Date, nextSlot: Date): NextAttempt {
  const step = STEPS_MS[consecutiveFailures - 1] ?? Infinity;
  const nextSyncAt = new Date(Math.min(endedAt.getTime() + step, nextSlot.getTime()));
  return { consecutiveFailures, nextSyncAt };
}

/**
 * The queue of the next attempt. `app-sync` has its own workers and the shared budget. If that has no
 * room, the app runs at its slot in `app-sync-scheduled`; the tick knows the budget and decides that.
 */
export function queueFor(consecutiveFailures: number): "app-sync" | "app-sync-scheduled" {
  const isStep = consecutiveFailures >= 1 && consecutiveFailures <= STEPS_MS.length;
  return isStep ? "app-sync" : "app-sync-scheduled";
}
