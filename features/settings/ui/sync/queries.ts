import { queryOptions, useMutation, useQuery } from "@tanstack/react-query";
import type { ServerClock } from "@/lib/datetime/server-clock";
import { useServerClock } from "@/lib/datetime/server-clock-provider";
import type { components } from "@/platform/http/api-types.gen";
import { callApi, NoAnswerError } from "@/platform/http/client";

export type Settings = components["schemas"]["Settings"];
export type Minutes = Settings["syncIntervalMinutes"];

const MINUTE_MS = 60_000;

const settingsQuery = (clock: ServerClock) =>
  queryOptions({
    queryKey: ["settings"],
    queryFn: async ({ signal }) => {
      const { data, meta } = await callApi("get", "/api/v1/settings", { signal });
      clock.observe(new Date(meta.serverTime));
      return data;
    },
  });

export const useSettings = () => useQuery(settingsQuery(useServerClock()));

/** Read again every minute: the use grows, and after the hour its reset would lie in the past. */
export const useRateLimits = () =>
  useQuery({
    queryKey: ["rate-limits"],
    queryFn: async ({ signal }) => (await callApi("get", "/api/v1/rate-limits", { signal })).data,
    refetchInterval: MINUTE_MS,
  });

/** Without an answer the change may have happened or not, so this looks. */
async function saveInterval(syncIntervalMinutes: Minutes): Promise<Settings> {
  try {
    return (await callApi("patch", "/api/v1/settings", { body: { syncIntervalMinutes } })).data;
  } catch (error) {
    if (!(error instanceof NoAnswerError)) throw error;
    const { data } = await callApi("get", "/api/v1/settings");
    if (data.syncIntervalMinutes !== syncIntervalMinutes) throw error;
    return data;
  }
}

/**
 * Saves the interval, one choice after the other. The page shows `variables` while it runs, and afterwards
 * the settings of the server, so a failure needs no way back.
 */
export function useSaveInterval() {
  const { queryKey } = settingsQuery(useServerClock());
  return useMutation({
    mutationFn: saveInterval,
    scope: { id: "sync-interval" },
    onSuccess: async (settings, _minutes, _result, { client }) => {
      // An answer that is still on its way may have the old interval.
      await client.cancelQueries({ queryKey });
      client.setQueryData(queryKey, settings);
    },
  });
}
