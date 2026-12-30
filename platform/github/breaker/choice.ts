import type { ProbeApp, Repository } from "../gateway";

/** Visible, synced at least once, and without a failure in a row (R-032). */
export const isHealthy = (app: ProbeApp): boolean =>
  app.visibility === "visible" && app.lastSyncedAt !== null && app.consecutiveFailures === 0;

const fullName = ({ owner, name }: Repository) => `${owner}/${name}`.toLowerCase();

/** By name for a repository that is not imported yet, because it has no ID. */
export const isSameApp = (app: ProbeApp, { appId, ...names }: Repository): boolean =>
  appId === undefined ? fullName(app) === fullName(names) : app.appId === appId;

/**
 * Up to `count` apps at random, none twice. At random, because a fixed order would ask the same broken
 * apps again when they relapse (ADR-0005). The same numbers and the same order of `apps` give the same
 * choice.
 */
export function chooseApps(
  apps: readonly ProbeApp[],
  count: number,
  random: () => number,
): readonly ProbeApp[] {
  if (count === 0 || apps.length === 0) return [];
  const index = Math.floor(random() * apps.length);
  const others = apps.toSpliced(index, 1);
  return [...apps.slice(index, index + 1), ...chooseApps(others, count - 1, random)];
}
