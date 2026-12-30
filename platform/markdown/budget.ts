/** The time that one sync may spend on its own parses. */
const BUDGET_MS = 60_000;

/**
 * Slow texts of a few apps must not hold up those of all others. So a sync parses until its time is over, and
 * leaves the rest to the next one. Only its own parses count. The wait for those of other syncs does not, or slow
 * apps would use up the time of a healthy one.
 */
export interface ParseBudget {
  readonly isSpent: () => boolean;
  readonly measure: <Result>(parse: () => Promise<Result>) => Promise<Result>;
}

export function createParseBudget(clock: { readonly now: () => number }): ParseBudget {
  let spentMs = 0;
  return {
    isSpent: () => spentMs >= BUDGET_MS,
    measure: async (parse) => {
      const startedAt = clock.now();
      try {
        return await parse();
      } finally {
        spentMs += clock.now() - startedAt;
      }
    },
  };
}
