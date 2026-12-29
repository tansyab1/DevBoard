import { createWrites } from "../breaker/writes";
import type { Outcome, PartOptions, PauseRecorder } from "../gateway";
import type { RateLimitHit } from "../schemas";

/** If GitHub names no time (ADR-0005). It doubles each time. */
const FIRST_PAUSE_MS = 60_000;
/** Like the gateway's limit for the times that GitHub names. */
const LONGEST_PAUSE_MS = 24 * 60 * 60_000;
const SERVER_ERROR = 500;

export interface Pause {
  /** The end in milliseconds, or `undefined` if requests may leave. */
  readonly activeUntil: () => number | undefined;
  /** How many limits have been hit. A request notes it when it leaves. */
  readonly hits: () => number;
  /** A pause from before a restart was found in the database. */
  readonly found: (until: number) => void;
  /** GitHub refused a request that left after `hitsBefore` hits. */
  readonly hit: (
    hit: RateLimitHit,
    hitsBefore: number,
  ) => { readonly until: number; readonly isNew: boolean };
  /** GitHub answered such a request, and not with a limit. */
  readonly answered: (outcome: Outcome, hitsBefore: number) => void;
}

/**
 * The pause that GitHub has asked for. It is kept in memory too, so that "Delete all data" does not lift it
 * (ADR-0005). It stops every request, for REST and for GraphQL.
 */
export function createPause(
  options: Pick<PartOptions, "clock" | "log" | "onResume"> & { readonly pauses: PauseRecorder },
): Pause {
  const { clock, log, onResume, pauses } = options;
  const store = createWrites(options);
  let until = 0;
  let hits = 0;
  /** Hits in turn without a time. */
  let untimed = 0;
  let isWatched = false;
  let hasRow = false;

  /** Runs beside the requests and never fails. */
  async function watch(): Promise<void> {
    if (isWatched) return;
    isWatched = true;
    try {
      for (let left = until - clock.now(); left > 0; left = until - clock.now()) {
        await clock.wait(left);
      }
    } catch {
      // The worker stops. The next one ends the row (`worker/heartbeat.ts`).
      return;
    } finally {
      isWatched = false;
    }
    if (hasRow) {
      hasRow = false;
      const endedAt = new Date(until);
      store(() => pauses.ended("rate_limit", endedAt));
    }
    log.info("The pause for the limit of GitHub is over");
    try {
      onResume();
    } catch (error) {
      log.error("The tick after a pause did not start", {}, error);
    }
  }

  /** Several requests can run into the same limit at once. Only one that left after it doubles the pause. */
  function lengthWithoutTime(isAfterLast: boolean): number {
    if (isAfterLast) untimed++;
    return Math.min(FIRST_PAUSE_MS * 2 ** Math.max(0, untimed - 1), LONGEST_PAUSE_MS);
  }

  return {
    activeUntil: () => (until > clock.now() ? until : undefined),
    hits: () => hits,
    found(stored) {
      until = Math.max(until, stored);
      void watch();
    },
    hit({ kind, retryAt }, hitsBefore) {
      const now = clock.now();
      const isAfterLast = hitsBefore === hits;
      if (isAfterLast) hits++;
      // A time that is over is none: the clock of DevBoard is fast, or GitHub sent 0 seconds.
      const isTimed = retryAt !== null && retryAt > now;
      until = Math.max(until, isTimed ? retryAt : now + lengthWithoutTime(isAfterLast));
      const isNew = !hasRow;
      if (isNew) {
        hasRow = true;
        store(() => pauses.started("rate_limit", new Date(now)));
        log.warn("GitHub asks for a pause", { kind, pauseMs: until - now });
      }
      void watch();
      return { until, isNew };
    },
    answered(outcome, hitsBefore) {
      if (!outcome.isSent || outcome.status === null || outcome.status >= SERVER_ERROR) return;
      if (hitsBefore === hits) untimed = 0;
    },
  };
}
