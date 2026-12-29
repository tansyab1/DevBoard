import type { OverviewApp } from "./view";

export const NOW = "2026-12-29T06:00:00.000Z";
const HOUR = 60 * 60 * 1_000;
export const hoursAgo = (hours: number): string =>
  new Date(Date.parse(NOW) - hours * HOUR).toISOString();

/** An app of the API with every field of FR-5, for tests. */
export function appOf(number: number, changes: Partial<OverviewApp> = {}): OverviewApp {
  const name = `app-${number}`;
  return {
    id: `id-${number}`,
    owner: "octo",
    name,
    description: `What ${name} does`,
    topics: [],
    isPrivate: false,
    visibility: "visible",
    status: "released",
    statusSource: "derived",
    attention: { score: 6, needsAttention: false, reason: null, oldestWaitingSince: null },
    latestRelease: {
      tag: `v1.${number}.0`,
      publishedAt: hoursAgo(72),
      url: `https://github.com/octo/${name}/releases/tag/v1`,
    },
    openIssues: 1_240,
    pullRequestsAwaitingReview: 3,
    unansweredIssues: 1,
    lastCommitAt: hoursAgo(5),
    links: [
      { type: "github", label: "Repository", url: `https://github.com/octo/${name}` },
      { type: "homepage", label: "Live site", url: `https://${name}.example` },
      { type: "package", label: name, url: `https://www.npmjs.com/package/${name}` },
    ],
    freshness: { state: "fresh", lastSyncedAt: hoursAgo(0), errorCode: null },
    ...changes,
  };
}

export const appsOf = (count: number): OverviewApp[] =>
  Array.from({ length: count }, (_, index) => appOf(index));
