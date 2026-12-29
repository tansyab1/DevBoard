import type { GatewayClock, Purpose } from "../gateway";

/** At most 600 requests in a minute (ADR-0005), one after the other and not all at its start. */
const SPACING_MS = 100;

/** How many may run at once: 8 for work that somebody waits for, 4 for the scheduled sync (ADR-0005). */
const LIMITS = { waitedFor: 8, scheduled: 4 } as const;
type Group = keyof typeof LIMITS;
/** The others have no limit of their own. A test request must never wait behind the sync. */
const GROUPS: Readonly<Partial<Record<Purpose, Group>>> = {
  scheduled: "scheduled",
  import: "waitedFor",
  webhook: "waitedFor",
  manual: "waitedFor",
};

export interface Pace {
  /** Waits until one more may run, and gives what ends its turn. Fails with the reason of the signal. */
  readonly takeTurn: (purpose: Purpose, signal: AbortSignal | undefined) => Promise<() => void>;
  /** Waits until the next request may leave. */
  readonly space: (signal: AbortSignal | undefined) => Promise<void>;
}

/** First come, first served. */
function createTurns(limit: number) {
  let running = 0;
  let queue: readonly (() => void)[] = [];

  const end = (): void => {
    const [next, ...others] = queue;
    queue = others;
    // The next one takes the place, so the number stays.
    if (next) next();
    else running--;
  };
  const waitInQueue = (signal: AbortSignal | undefined): Promise<void> =>
    new Promise((resolve, reject) => {
      const start = () => {
        signal?.removeEventListener("abort", leave);
        resolve();
      };
      const leave = () => {
        queue = queue.filter((other) => other !== start);
        reject(signal?.reason as Error);
      };
      queue = [...queue, start];
      signal?.addEventListener("abort", leave, { once: true });
    });

  return async (signal: AbortSignal | undefined): Promise<() => void> => {
    if (running < limit) running++;
    else await waitInQueue(signal);
    return end;
  };
}

/** The pace of this process. It is not stored: the next worker starts 15 seconds later (ADR-0004). */
export function createPace(clock: GatewayClock): Pace {
  const turns = {
    waitedFor: createTurns(LIMITS.waitedFor),
    scheduled: createTurns(LIMITS.scheduled),
  };
  let nextAt = 0;
  let lastNow = 0;

  return {
    async takeTurn(purpose, signal) {
      const group = GROUPS[purpose];
      return group ? turns[group](signal) : () => {};
    },
    async space(signal) {
      const now = clock.now();
      // After a clock was set back, the old time could be hours away.
      const at = now < lastNow ? now : Math.max(now, nextAt);
      lastNow = now;
      nextAt = at + SPACING_MS;
      if (at > now) await clock.wait(at - now, signal);
    },
  };
}
