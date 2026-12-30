/** Relative times change this often (R-036). */
export const TICK_MS = 60_000;

/** The time of the server, as far as the browser knows it. */
export interface ServerClock {
  /** Milliseconds since 1970. Stays the same between two ticks, so all ages on a page agree. */
  readonly now: () => number;
  /** Takes over `meta.serverTime` of an answer that has just arrived. */
  readonly observe: (serverTime: Date) => void;
  /** Calls `listener` after each change. All subscribers share one timer. */
  readonly subscribe: (listener: () => void) => () => void;
}

/**
 * Counts on from the time of the last answer. It never reads the date of the browser, which may be
 * wrong or jump (architecture §7); `elapsed` is a stopwatch that only runs forward.
 *
 * Some browsers stop that stopwatch while the computer sleeps. The clock is then late until the
 * next answer, so load one when the tab becomes visible.
 */
export function createServerClock(
  serverTime: Date,
  elapsed: () => number = () => performance.now(),
): ServerClock {
  const listeners = new Set<() => void>();
  /** Time of the server when `elapsed` was 0. */
  let origin = serverTime.getTime() - elapsed();
  let now = serverTime.getTime();
  let stopTicking: (() => void) | undefined;

  const read = () => {
    // Fractions of a millisecond would make data of exactly 30 minutes stale.
    now = Math.round(origin + elapsed());
  };
  const update = () => {
    read();
    listeners.forEach((listener) => listener());
  };
  const startTicking = () => {
    // Browsers slow down the timers of a hidden tab, so it also updates when it is shown again.
    const onVisibilityChange = () => {
      if (document.visibilityState === "visible") update();
    };
    const timer = setInterval(update, TICK_MS);
    document.addEventListener("visibilitychange", onVisibilityChange);
    return () => {
      clearInterval(timer);
      document.removeEventListener("visibilitychange", onVisibilityChange);
    };
  };

  return {
    now: () => now,
    observe(time) {
      // An answer is never newer than now, but it can be older: it was slow, or it is a copy that
      // the router kept. The latest time that any answer proves is the best one.
      origin = Math.max(origin, time.getTime() - elapsed());
      update();
    },
    subscribe(listener) {
      if (!stopTicking) {
        read();
        stopTicking = startTicking();
      }
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
        if (listeners.size > 0) return;
        stopTicking?.();
        stopTicking = undefined;
      };
    },
  };
}
