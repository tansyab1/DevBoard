import { searchApps } from "../../domain/search";
import type { UrlState } from "../../domain/url-state";
import type { OverviewApp } from "../overview-table/view";

const time = (date: string | null | undefined): number => (date ? Date.parse(date) : -Infinity);
const compare = <Value extends number | string>(a: Value, b: Value): number =>
  a < b ? -1 : a > b ? 1 : 0;

/** The apps come sorted by attention. Two that are equal in another sort stay in that order. */
const COMPARE = {
  name: (a, b) => compare(a.name.toLowerCase(), b.name.toLowerCase()),
  activity: (a, b) => compare(time(b.lastCommitAt), time(a.lastCommitAt)),
  release: (a, b) =>
    compare(time(b.latestRelease?.publishedAt), time(a.latestRelease?.publishedAt)),
} satisfies Record<
  Exclude<UrlState["sort"], "attention">,
  (a: OverviewApp, b: OverviewApp) => number
>;

/** What the toolbar shows of all visible apps. */
export function selectApps(
  apps: readonly OverviewApp[],
  { sort, status, query }: UrlState,
): readonly OverviewApp[] {
  const ofStatus = status === "all" ? apps : apps.filter((app) => app.status === status);
  const found = searchApps(ofStatus, query);
  return sort === "attention" ? found : found.toSorted(COMPARE[sort]);
}
