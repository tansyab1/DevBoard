import { useMutationState, useQuery, useQueryClient } from "@tanstack/react-query";
import { useRouter } from "next/navigation";
import { useEffect, useRef } from "react";
import type { OverviewApp } from "@/features/portfolio/ui/overview-table/view";
import { VISIBILITY, type VisibilityChange } from "@/features/portfolio/ui/visibility-changes";
import { callApi } from "@/platform/http/client";

const HIDDEN_LIST = ["apps", "hidden"];

interface HiddenList {
  readonly apps: readonly OverviewApp[];
  readonly serverTime: string;
}

/** What the API does not tell of a hidden app, by its ID. The page reads it from the database. */
export type HiddenFacts = Readonly<
  Record<string, { readonly hiddenAt: string; readonly repositoryId: string }>
>;

async function readHidden(signal: AbortSignal): Promise<HiddenList> {
  const apps = new Map<string, OverviewApp>();
  for (let cursor: string | undefined; ;) {
    const query = { visibility: "hidden", cursor } as const;
    const { data, meta } = await callApi("get", "/api/v1/apps", { query, signal });
    for (const app of data) apps.set(app.id, app);
    if (meta.nextCursor === null) return { apps: [...apps.values()], serverTime: meta.serverTime };
    cursor = meta.nextCursor;
  }
}

interface Change extends VisibilityChange {
  /** The time of the server after it, or `null` while it runs. */
  readonly doneAt: string | null;
}

/** The requests of this browser that hide or unhide an app, without those that failed. The newest is the last. */
function useChanges(): readonly Change[] {
  return useMutationState({
    filters: { mutationKey: VISIBILITY },
    select: ({ state }): Change | null => {
      const change = state.variables as VisibilityChange | undefined;
      if (!change || (state.status !== "pending" && state.status !== "success")) return null;
      const answer = state.data as { meta: { serverTime: string } } | undefined;
      return { ...change, doneAt: answer?.meta.serverTime ?? null };
    },
  }).filter((change) => change !== null);
}

/** The list of the server with what this browser has changed since, so that a row moves at once (R-007). */
function withChanges({ apps, serverTime }: HiddenList, changes: readonly Change[]) {
  const since = Date.parse(serverTime);
  const shown = new Map(apps.map((app) => [app.id, app]));
  for (const { app, visibility, doneAt } of changes) {
    if (doneAt !== null && Date.parse(doneAt) < since) continue;
    if (visibility === "visible") shown.delete(app.id);
    else if (!shown.has(app.id)) shown.set(app.id, app);
  }
  return [...shown.values()];
}

/** The hidden apps. After `remove`, the caller reads the lists again: one that is on its way can have the app. */
export function useHiddenApps(facts: HiddenFacts) {
  const client = useQueryClient();
  const router = useRouter();
  const list = useQuery({ queryKey: HIDDEN_LIST, queryFn: ({ signal }) => readHidden(signal) });
  const changes = useChanges();

  // Newer than the facts, for an app that was hidden before.
  const hiddenHere = new Map(
    changes.flatMap(({ app, visibility, doneAt }) =>
      visibility === "hidden" && doneAt !== null ? [[app.id, doneAt]] : [],
    ),
  );
  const apps =
    list.data &&
    withChanges(list.data, changes).map((app) => {
      const time = hiddenHere.get(app.id) ?? facts[app.id]?.hiddenAt;
      const hiddenAt = time === undefined ? undefined : new Date(time);
      return { ...app, hiddenAt, repositoryId: facts[app.id]?.repositoryId };
    });

  /** Each app is asked for once: without an answer, its row stays without the date. */
  const asked = useRef(new Set<string>());
  useEffect(() => {
    const unknown = (list.data?.apps ?? []).filter(
      ({ id }) => !facts[id] && !asked.current.has(id),
    );
    if (unknown.length === 0) return;
    for (const { id } of unknown) asked.current.add(id);
    router.refresh();
  }, [list.data, facts, router]);

  const remove = (id: string) =>
    client.setQueryData<HiddenList>(
      HIDDEN_LIST,
      (known) => known && { ...known, apps: known.apps.filter((app) => app.id !== id) },
    );

  return {
    apps,
    hasFailed: list.isError && !list.data,
    reload: () => void list.refetch(),
    remove,
  };
}
