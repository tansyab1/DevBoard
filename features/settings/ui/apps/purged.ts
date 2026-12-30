import { type QueryClient, useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useTranslations } from "next-intl";
import { toast } from "@/components/ui/sonner";
import { ApiError, callApi, NoAnswerError } from "@/platform/http/client";

const PURGED = ["excluded-repositories"];
const PAGE_LIMIT = 100;

/** The IDs of the purged repositories, which is all that DevBoard keeps of them (A-UX10). */
export const usePurged = () =>
  useQuery({ queryKey: PURGED, queryFn: ({ signal }) => readPurged(signal) });

async function readPurged(signal?: AbortSignal): Promise<string[]> {
  const ids = new Set<string>();
  for (let cursor: string | undefined; ;) {
    const query = { limit: PAGE_LIMIT, cursor };
    const { data, meta } = await callApi("get", "/api/v1/excluded-repositories", {
      ...{ query, signal },
    });
    for (const { githubRepoId } of data) ids.add(githubRepoId);
    if (meta.nextCursor === null) return [...ids];
    cursor = meta.nextCursor;
  }
}

/** Changes the list until the caller reads it again. One that is on its way can be older than the change. */
export function changePurged(client: QueryClient, change: (ids: readonly string[]) => string[]) {
  client.setQueryData<string[]>(PURGED, (ids) => ids && change(ids));
}

/** A repeat finds nothing to do if the first request has done it, and so does one after another tab. */
async function readmit(githubRepoId: string): Promise<void> {
  const send = () =>
    callApi("delete", "/api/v1/excluded-repositories/{githubRepoId}", { path: { githubRepoId } });
  try {
    await send().catch((error: unknown) => {
      if (error instanceof NoAnswerError) return send();
      throw error;
    });
  } catch (error) {
    if (error instanceof ApiError && error.code === "not_found") return;
    if (error instanceof ApiError && error.code === "unauthenticated") throw error;
    // The server can have done it all the same, and then it is no longer in the list.
    const isStillThere = await readPurged().then(
      (ids) => ids.includes(githubRepoId),
      () => true,
    );
    if (isStillThere) throw error;
  }
}

/** "Unhide and re-import" of one repository (R-008). `onGone` is called before its row goes. */
export function useReadmit(repositoryId: string, onGone: () => void) {
  const t = useTranslations();
  const client = useQueryClient();
  const { mutate, isPending } = useMutation({
    networkMode: "always",
    mutationFn: () => readmit(repositoryId),
    onSuccess: () => {
      onGone();
      changePurged(client, (ids) => ids.filter((id) => id !== repositoryId));
      toast.success(t("settings.apps.readmitStarted", { repositoryId }));
      void client.invalidateQueries();
    },
    onError: (error) => {
      // The page is being left.
      if (error instanceof ApiError && error.code === "unauthenticated") return;
      toast.error(t("settings.apps.readmitFailed", { repositoryId }), {
        action: { label: t("common.retry"), onClick: () => mutate() },
      });
      void client.invalidateQueries({ queryKey: PURGED });
    },
  });
  return { readmit: () => mutate(), isPending };
}
