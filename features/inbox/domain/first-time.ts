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

const NEWEST = 10;
const IN_TURN = 10;

/**
 * Whose earlier items one job looks up. Each costs a request, and an app can have hundreds of waiting items, so
 * a job asks for the 10 authors of the newest items and for 10 of the others, who take turns.
 *
 * Named assumption, because ADR-0005 has no limit for this check. `authors` has the newest first.
 */
export function authorsOfTurn<T>(authors: readonly T[], turn: number): readonly T[] {
  const others = authors.slice(NEWEST);
  const start = others.length === 0 ? 0 : (turn * IN_TURN) % others.length;
  const inTurn = [...others.slice(start), ...others.slice(0, start)].slice(0, IN_TURN);
  return [...authors.slice(0, NEWEST), ...inTurn];
}
