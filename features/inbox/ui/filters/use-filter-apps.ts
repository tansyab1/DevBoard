import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useEffect, useState } from "react";
import { callApi } from "@/platform/http/client";
import { EACH_MINUTE } from "../list/waiting-count";
import type { InboxApp } from "./app-filter";

const APPS = ["inbox-apps"];

type Start = { readonly apps: readonly InboxApp[] } | null;

/**
 * The visible apps, for the filter. It shows before they are known, and stays the same element when they come.
 * First they are those that the server has read, if it could, and then those of the API.
 */
export function useFilterApps(initial: Promise<Start>): readonly InboxApp[] | undefined {
  const client = useQueryClient();
  const [isStarted, setIsStarted] = useState(false);
  useEffect(() => {
    let isWanted = true;
    void initial.then((start) => {
      if (!isWanted) return;
      if (start) client.setQueryData(APPS, byName(start.apps));
      setIsStarted(true);
    });
    return () => void (isWanted = false);
  }, [client, initial]);

  const { data } = useQuery({
    queryKey: APPS,
    queryFn: ({ signal }) => readApps(signal),
    enabled: isStarted,
    ...EACH_MINUTE,
  });
  return data;
}

const byName = (apps: readonly InboxApp[]): readonly InboxApp[] =>
  apps.toSorted(
    (one, other) => one.name.localeCompare(other.name) || one.owner.localeCompare(other.owner),
  );

async function readApps(signal: AbortSignal): Promise<readonly InboxApp[]> {
  const byId = new Map<string, InboxApp>();
  let cursor: string | undefined;
  do {
    const { data, meta } = await callApi("get", "/api/v1/apps", { query: { cursor }, signal });
    for (const { id, owner, name } of data) byId.set(id, { id, owner, name });
    cursor = meta.nextCursor ?? undefined;
  } while (cursor !== undefined);
  return byName([...byId.values()]);
}
