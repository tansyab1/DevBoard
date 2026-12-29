"use client";

import { useQuery, useQueryClient } from "@tanstack/react-query";
import { use, useEffect } from "react";
import { useServerClock } from "@/lib/datetime/server-clock-provider";
import { APP_LIST, withRunningChanges } from "../visibility-changes";
import { type AppList, loadAppList } from "./app-list";

/** The list loads again when the owner comes back to the page after this time. */
const FRESH_MS = 60_000;

/** The visible apps: first those that the server has read for this page, or `null` if it could not. */
export function useAppList(initial: Promise<AppList | null>) {
  const client = useQueryClient();
  const first = use(initial);
  return useQuery({
    queryKey: APP_LIST,
    queryFn: async ({ signal }) => {
      const runId = client.getQueryData<AppList>(APP_LIST)?.refresh?.runId;
      return withRunningChanges(client, await loadAppList(runId, signal));
    },
    initialData: () => (first ? withRunningChanges(client, first) : undefined),
    staleTime: FRESH_MS,
  });
}

/** Takes over what the server has read for a later visit, and corrects the clock by every answer. */
export function useServerAnswers(initial: Promise<AppList | null>, list: AppList | undefined) {
  const client = useQueryClient();
  const clock = useServerClock();
  const first = use(initial);
  const serverTime = list?.serverTime;

  useEffect(() => {
    if (!first) return;
    client.setQueryData<AppList>(APP_LIST, (known) =>
      known && known.serverTime >= first.serverTime ? known : withRunningChanges(client, first),
    );
  }, [client, first]);

  useEffect(() => {
    if (serverTime) clock.observe(new Date(serverTime));
  }, [clock, serverTime]);
}
