/** R-024: at most 5 pages of 100 are read. */
export const MOST_COUNTED_CONTRIBUTORS = 500;

/**
 * What is stored of a list that has more pages, in `apps.contributors` and in the snapshots: "more than 500",
 * and not a number that was counted. An assumption without a column of its own.
 */
export const UNCOUNTED_CONTRIBUTORS = MOST_COUNTED_CONTRIBUTORS + 1;

/** Whether a stored number means "500+". Ask this wherever the number shows, in a chart too. */
export const isContributorCountIncomplete = (stored: number | null): boolean =>
  stored !== null && stored >= UNCOUNTED_CONTRIBUTORS;
