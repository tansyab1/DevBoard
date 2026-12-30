/** The same names as `AppStatus` in the API contract. A status has no name for "unknown". */
export type AppStatus = "idea" | "building" | "released" | "maintained" | "archived";

export interface StatusFacts {
  /** As GitHub marks the repository. */
  readonly isArchived: boolean;
  /** Of the newest release that is not a draft (`latestPublishedAt`), or `null` if there is none. */
  readonly latestPublishedAt: Date | null;
  /** As `workflow/state.json` names it. A missing file, an invalid file and an unknown name count as none. */
  readonly workflowStage: string | null;
  /** `null` until GitHub has given the number. */
  readonly commits: number | null;
}

const IDEA_STAGES: readonly string[] = [
  "intake",
  "product",
  "design",
  "architecture",
  "specification",
];
const LATER_STAGES: readonly string[] = ["implementation", "qa", "deployment", "maintenance"];
/** An app without a workflow stage is an idea up to and including this number. */
const IDEA_MAX_COMMITS = 5;
/** 30 × 24 hours, not a calendar month (R-011). */
const RELEASED_MAX_AGE_MS = 30 * 24 * 60 * 60 * 1_000;

/**
 * The first rule of R-011 that fits. A status from `.devboard.yml` goes before all of them; the caller
 * applies it (R-012).
 */
export function deriveStatus(facts: StatusFacts, now: Date): AppStatus {
  if (facts.isArchived) return "archived";
  if (facts.latestPublishedAt === null) return isIdea(facts) ? "idea" : "building";
  const age = now.getTime() - facts.latestPublishedAt.getTime();
  return age <= RELEASED_MAX_AGE_MS ? "released" : "maintained";
}

function isIdea({ workflowStage, commits }: StatusFacts): boolean {
  if (workflowStage !== null) {
    if (IDEA_STAGES.includes(workflowStage)) return true;
    if (LATER_STAGES.includes(workflowStage)) return false;
  }
  // R-011 leaves an unknown number open. "Building" would claim progress that nothing shows.
  return commits === null || commits <= IDEA_MAX_COMMITS;
}

/** A pre-release counts as published, a draft never does (A-AR3). */
export function latestPublishedAt(
  releases: readonly { readonly isDraft: boolean; readonly publishedAt: Date | null }[],
): Date | null {
  return releases
    .filter((release) => !release.isDraft)
    .map((release) => release.publishedAt)
    .reduce((latest, date) => (date && (!latest || date > latest) ? date : latest), null);
}
