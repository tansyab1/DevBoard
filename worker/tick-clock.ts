/** `/healthz` fails when no tick has finished for this time (ADR-0008). */
const LIMIT_MS = 180_000;

/** Knows when the last `schedule-tick` has finished, for `/healthz`. */
export interface TickClock {
  /** The time counts from here. Called when this process gets the lock, because a standby has no ticks. */
  begin(): void;
  /** For the handler of `schedule-tick`, at the end of a tick that did its work. */
  finished(): void;
  isLate(): boolean;
}

export function createTickClock(now: () => number): TickClock {
  let last = Infinity;
  const mark = () => {
    last = now();
  };
  return { begin: mark, finished: mark, isLate: () => now() - last >= LIMIT_MS };
}
