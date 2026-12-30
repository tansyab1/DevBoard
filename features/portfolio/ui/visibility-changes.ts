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
  /**
   * The IDs before the app, to put it back in its place until the server gives the right one. Without them
   * nobody knows the place, and the app comes back with the next list of the server.
   */
  readonly before: readonly string[] | undefined;
}

export function changed(list: AppList, { app, visibility, before }: VisibilityChange): AppList {
  const others = list.apps.filter(({ id }) => id !== app.id);
  if (visibility === "hidden") return { ...list, apps: others };
  if (others.length < list.apps.length || !before) return list;
  const place = others.findLastIndex(({ id }) => before.includes(id)) + 1;
  return { ...list, apps: others.toSpliced(place, 0, app) };
}

type VisibilityAnswer = { readonly meta: { readonly serverTime: string } };
type VisibilityMutation = Mutation<VisibilityAnswer, Error, VisibilityChange>;

/** The oldest first. React Query drops each one a few minutes after its end. */
const visibilityMutations = (client: QueryClient) =>
  client.getMutationCache().findAll({ mutationKey: VISIBILITY }) as unknown as VisibilityMutation[];

/** The newest request for an app decides, also about what an older one has done. */
export function newestChanges(client: QueryClient): ReadonlyMap<string, VisibilityMutation> {
  return new Map(
    visibilityMutations(client).flatMap((mutation) => {
      const { variables } = mutation.state;
      return variables ? [[variables.app.id, mutation]] : [];
    }),
  );
}

/**
 * A list that was read before a request has ended can be older than what it did. Both times are of the
 * server, and with the same one the change counts, because it is no change if the list knows it. A newer
 * list knows of everything before it, also of what another tab has done.
 */
export function withRunningChanges(client: QueryClient, list: AppList): AppList {
  const latest = new Map(
    visibilityMutations(client).flatMap(({ state: { status, data, variables } }) => {
      if (!variables) return [];
      const isDone = status === "success" && endOf(data) >= Date.parse(list.serverTime);
      return isDone || status === "pending" ? [[variables.app.id, variables]] : [];
    }),
  );
  return [...latest.values()].reduce(changed, list);
}

/** The time of the server in the answer, which it takes after the change is stored. */
const endOf = (answer: VisibilityAnswer | undefined): number =>
  Date.parse(answer?.meta.serverTime ?? "");
