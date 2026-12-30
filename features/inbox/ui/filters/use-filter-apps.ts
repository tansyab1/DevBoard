import { useQuery } from "@tanstack/react-query";
import { useEffect, useState } from "react";
import { callApi } from "@/platform/http/client";
import type { InboxApp } from "./app-filter";

const MINUTE_MS = 60_000;

type Start = { readonly apps: readonly InboxApp[] } | null;

/**
 * The visible apps, for the filter. It shows before they are known, and stays the same element when they come.
 * If the server could not read them, the browser asks until it has them.
 */
export function useFilterApps(initial: Promise<Start>): readonly InboxApp[] | undefined {
  const [start, setStart] = useState<Start>();
  useEffect(() => {
    let isWanted = true;
    void initial.then((value) => {
      if (isWanted) setStart(value);
    });
    return () => void (isWanted = false);
  }, [initial]);

  const { data } = useQuery({
    queryKey: ["inbox-apps"],
    queryFn: ({ signal }) => readApps(signal),
    enabled: start === null,
    networkMode: "always",
    refetchInterval: ({ state }) => (state.data ? false : MINUTE_MS),
  });
  return start?.apps ?? data;
}

async function readApps(signal: AbortSignal): Promise<readonly InboxApp[]> {
  const byId = new Map<string, InboxApp>();
  let cursor: string | undefined;
  do {
    const { data, meta } = await callApi("get", "/api/v1/apps", { query: { cursor }, signal });
    for (const { id, owner, name } of data) byId.set(id, { id, owner, name });
    cursor = meta.nextCursor ?? undefined;
  } while (cursor !== undefined);
  // As the server sorts them. The API gives them by what needs attention.
  return [...byId.values()].sort(
    (one, other) => one.name.localeCompare(other.name) || one.owner.localeCompare(other.owner),
  );
}
