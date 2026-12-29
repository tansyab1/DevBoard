export interface EarlierItem {
  readonly kind: "issue" | "pull_request";
  readonly isMerged: boolean;
}

/**
 * R-027, "First-time contributor": nobody whose earlier items in the repository have an issue or a merged
 * pull request. `null`: they are not known, for example because GitHub refused the search, so no badge.
 */
export const isFirstTimeContributor = (earlier: readonly EarlierItem[] | null): boolean =>
  earlier !== null && !earlier.some(({ kind, isMerged }) => kind === "issue" || isMerged);

/**
 * How many authors one job looks up. Each costs a request, and an app can have hundreds of waiting items.
 * Named assumption, because ADR-0005 has no limit for this check.
 */
export const AUTHORS_PER_JOB = 20;
