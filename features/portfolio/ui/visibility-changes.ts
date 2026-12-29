import type { Mutation, QueryClient } from "@tanstack/react-query";
import type { AppList } from "./overview-table/app-list";
import type { OverviewApp } from "./overview-table/view";

export const APP_LIST = ["apps", "visible"];
/** Of every request that hides or unhides an app. */
export const VISIBILITY = ["app-visibility"];

/** The list as it will be once a request has worked. */
export interface VisibilityChange {
  readonly app: OverviewApp;
  readonly visibility: OverviewApp["visibility"];
  /** The IDs before the app, to put it back in its place until the server gives the right one. */
  readonly before: readonly string[];
}

export function changed(list: AppList, { app, visibility, before }: VisibilityChange): AppList {
  const others = list.apps.filter(({ id }) => id !== app.id);
  if (visibility === "hidden") return { ...list, apps: others };
  if (others.length < list.apps.length) return list;
  const place = others.findLastIndex(({ id }) => before.includes(id)) + 1;
  return { ...list, apps: others.toSpliced(place, 0, app) };
}

type VisibilityMutation = Mutation<unknown, Error, VisibilityChange>;

/** The newest request for an app decides, also about what an older one has done. */
export function newestChanges(client: QueryClient): ReadonlyMap<string, VisibilityMutation> {
  const all = client.getMutationCache().findAll({ mutationKey: VISIBILITY });
  return new Map(
    (all as unknown as VisibilityMutation[]).flatMap((mutation) => {
      const { variables } = mutation.state;
      return variables ? [[variables.app.id, mutation]] : [];
    }),
  );
}

/** A list that was read while a request runs can be older than it. */
export function withRunningChanges(client: QueryClient, list: AppList): AppList {
  return [...newestChanges(client).values()]
    .filter(({ state }) => state.status === "pending")
    .map(({ state }) => state.variables)
    .filter((change) => change !== undefined)
    .reduce(changed, list);
}
