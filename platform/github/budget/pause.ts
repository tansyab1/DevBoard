import { createWrites } from "../breaker/writes";
import type { Outcome, PartOptions, PauseRecorder } from "../gateway";
import type { RateLimitHit } from "../schemas";
import { pauseEnd } from "./shares";
import type { StoredPause } from "./store";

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
  /** What the database says. It can be a pause from before a restart. */
  readonly found: (stored: readonly StoredPause[]) => void;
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
  options: Pick<PartOptions, "clock" | "log" | "onResume"> & {
    readonly pauses: PauseRecorder;
    /** The pause is over. Called before `onResume`. */
    readonly onEnd: () => void;
  },
): Pause {
  const { clock, log, onEnd, onResume, pauses } = options;
  const store = createWrites(options);
  let until = 0;
  /** What was left when the end was last set. */
  let length = 0;
  let changes = 0;
  /** The stored ends that this pause has. Read again, they must not make it longer. */
  const known = new Set<number>();
  let hits = 0;
  /** Hits in turn without a time. */
  let untimed = 0;
  let isWatched = false;
  /** Of the open row in `sync_pauses`. */
  let rowStartedAt: number | undefined;

  /** After the clock was set back, never more than the whole pause. */
  function timeLeft(): number {
    const now = clock.now();
    until = Math.min(until, now + length);
    return until - now;
  }

  function extendTo(end: number): void {
    const left = end - clock.now();
    if (left <= Math.max(0, timeLeft())) return;
    until = end;
    length = left;
    changes++;
    void watch();
  }

  /** Runs beside the requests and never fails. A wait that is over ends the pause, whatever the clock says. */
  async function watch(): Promise<void> {
    if (isWatched) return;
    isWatched = true;
    try {
      let changesBefore: number;
      do {
        changesBefore = changes;
        await clock.wait(timeLeft());
      } while (changesBefore !== changes);
    } catch {
      // The worker stops. The next one ends the row (`worker/heartbeat.ts`).
      return;
    } finally {
      isWatched = false;
    }
    until = Math.min(until, clock.now());
    if (rowStartedAt !== undefined) {
      // The database refuses a row that ends before it starts.
      const endedAt = new Date(Math.max(until, rowStartedAt));
      rowStartedAt = undefined;
      store(() => pauses.ended("rate_limit", endedAt));
    }
    onEnd();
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
    activeUntil: () => (timeLeft() > 0 ? until : undefined),
    hits: () => hits,
    found(stored) {
      const now = clock.now();
      for (const row of stored) {
        const end = pauseEnd(row, now);
        if (end <= now || known.has(row.blockedUntil)) continue;
        known.add(row.blockedUntil);
        extendTo(end);
      }
    },
    hit({ kind, retryAt }, hitsBefore) {
      const now = clock.now();
      const isAfterLast = hitsBefore === hits;
      if (isAfterLast) hits++;
      // A time that is over is none: the clock of DevBoard is fast, or GitHub sent 0 seconds.
      const isTimed = retryAt !== null && retryAt > now;
      extendTo(isTimed ? retryAt : now + lengthWithoutTime(isAfterLast));
      known.add(until);
      const isNew = rowStartedAt === undefined;
      if (isNew) {
        rowStartedAt = now;
        store(() => pauses.started("rate_limit", new Date(now)));
        log.warn("GitHub asks for a pause", { kind, pauseMs: until - now });
      }
      return { until, isNew };
    },
    answered(outcome, hitsBefore) {
      if (!outcome.isSent || outcome.status === null || outcome.status >= SERVER_ERROR) return;
      if (hitsBefore === hits) untimed = 0;
    },
  };
}
