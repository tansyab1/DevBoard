"use client";

import { useQuery, useQueryClient } from "@tanstack/react-query";
import { use, useEffect } from "react";
import { useServerClock } from "@/lib/datetime/server-clock-provider";
import { type AppList, loadAppList } from "./app-list";

const APP_LIST = ["apps", "visible"];
/** The list loads again when the owner comes back to the page after this time. */
const FRESH_MS = 60_000;

/** The visible apps: first those that the server has read for this page, or `null` if it could not. */
export function useAppList(initial: Promise<AppList | null>) {
  const client = useQueryClient();
  const first = use(initial);
  return useQuery({
    queryKey: APP_LIST,
    queryFn: ({ signal }) =>
      loadAppList(client.getQueryData<AppList>(APP_LIST)?.refresh?.runId, signal),
    initialData: first ?? undefined,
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
      known && known.serverTime >= first.serverTime ? known : first,
    );
  }, [client, first]);

  useEffect(() => {
    if (serverTime) clock.observe(new Date(serverTime));
  }, [clock, serverTime]);
}
