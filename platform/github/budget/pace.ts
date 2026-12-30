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

/** The order in which waiting requests leave: those with a lower number first. The others have 1. */
const RANKS: Readonly<Partial<Record<Purpose, number>>> = { probe: 0, enrich: 2, star_history: 2 };
const USUAL_RANK = 1;

type Signal = AbortSignal | undefined;

export interface Pace {
  /** Waits until one more may run, and gives what ends its turn. Fails with the reason of the signal. */
  readonly takeTurn: (purpose: Purpose, signal: Signal) => Promise<() => void>;
  /**
   * Waits until the next request may leave. A test request goes first, because sync waits for it. What is there for
   * the time after a sync goes last (R-005): it leaves when no other request waits.
   */
  readonly space: (purpose: Purpose, signal: Signal) => Promise<void>;
}

interface Waiter {
  readonly rank: number;
  readonly start: () => void;
  readonly fail: (error: Error) => void;
}

/** First come, first served, among those with the lowest rank. */
function createQueue() {
  let waiters: readonly Waiter[] = [];
  const remove = (waiter: Waiter): void => {
    waiters = waiters.filter((other) => other !== waiter);
  };
  return {
    isEmpty: () => waiters.length === 0,
    take(): Waiter | undefined {
      const lowest = Math.min(...waiters.map(({ rank }) => rank));
      const next = waiters.find(({ rank }) => rank === lowest);
      if (next) remove(next);
      return next;
    },
    failAll(error: Error): void {
      const all = waiters;
      waiters = [];
      for (const { fail } of all) fail(error);
    },
    wait: (signal: Signal, rank = USUAL_RANK): Promise<void> =>
      new Promise((resolve, reject) => {
        const leave = () => {
          remove(waiter);
          reject(signal?.reason as Error);
        };
        const stay = () => signal?.removeEventListener("abort", leave);
        const waiter: Waiter = {
          rank,
          start: () => {
            stay();
            resolve();
          },
          fail: (error) => {
            stay();
            reject(error);
          },
        };
        waiters = [...waiters, waiter];
        signal?.addEventListener("abort", leave, { once: true });
      }),
  };
}

function createTurns(limit: number) {
  const queue = createQueue();
  let running = 0;
  const end = (): void => {
    const next = queue.take();
    // The next one takes the place, so the number stays.
    if (next) next.start();
    else running--;
  };
  return async (signal: Signal): Promise<() => void> => {
    if (running < limit) running++;
    else await queue.wait(signal);
    return end;
  };
}

function createSpacing(clock: GatewayClock) {
  const queue = createQueue();
  let nextAt = 0;
  let isWorking = false;

  /** Never longer than one step, also after the clock was set back. */
  const timeLeft = (): number => Math.min(nextAt - clock.now(), SPACING_MS);
  const leaveNow = (): void => {
    const now = clock.now();
    // A timer that comes a little early must not make the next step shorter.
    nextAt = (timeLeft() < SPACING_MS ? Math.max(now, nextAt) : now) + SPACING_MS;
  };

  /** Lets the waiting ones leave, one in each step. Never fails. */
  async function work(): Promise<void> {
    isWorking = true;
    try {
      while (!queue.isEmpty()) {
        await clock.wait(Math.max(0, timeLeft()));
        const next = queue.take();
        // Its signal can have ended the last one meanwhile.
        if (!next) break;
        leaveNow();
        next.start();
      }
    } catch (error) {
      // The worker stops.
      queue.failAll(error as Error);
    } finally {
      isWorking = false;
    }
  }

  return async (purpose: Purpose, signal: Signal): Promise<void> => {
    signal?.throwIfAborted();
    if (!isWorking && timeLeft() <= 0) return leaveNow();
    const ended = queue.wait(signal, RANKS[purpose]);
    if (!isWorking) void work();
    await ended;
  };
}

/** The pace of this process. It is not stored: the next worker starts 15 seconds later (ADR-0004). */
export function createPace(clock: GatewayClock): Pace {
  const turns = {
    waitedFor: createTurns(LIMITS.waitedFor),
    scheduled: createTurns(LIMITS.scheduled),
  };
  return {
    async takeTurn(purpose, signal) {
      signal?.throwIfAborted();
      const group = GROUPS[purpose];
      return group ? turns[group](signal) : () => {};
    },
    space: createSpacing(clock),
  };
}
