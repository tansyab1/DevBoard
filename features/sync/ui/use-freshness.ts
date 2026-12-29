import { type QueryClient, queryOptions, useQuery, useQueryClient } from "@tanstack/react-query";
import type { ServerClock } from "@/lib/datetime/server-clock";
import { useServerClock } from "@/lib/datetime/server-clock-provider";
import type { components } from "@/platform/http/api-types.gen";
import { ApiError, callApi } from "@/platform/http/client";

type Schemas = components["schemas"];
type SyncStatus = Schemas["SyncStatus"];
type SyncRun = Schemas["SyncRun"];

/** Every query of the status begins with it. Invalidate it after the start of a run. */
export const SYNC_STATUS = ["sync-status"];

const MINUTE_MS = 60_000;
/** Architecture §7: the progress of a run that is active. */
const RUN_MS = 2_000;

// `always`: DevBoard can run in a network without the internet, where the browser says that it is offline.
const NETWORK = { networkMode: "always" } as const;

const statusQuery = (clock: ServerClock) =>
  queryOptions({
    ...NETWORK,
    queryKey: [...SYNC_STATUS, "global"],
    queryFn: async ({ signal }) => {
      // The header names no app, and the answer counts all of them, whatever the page.
      const { data, meta } = await callApi("get", "/api/v1/sync-status", {
        ...{ query: { limit: 1 }, signal },
      });
      clock.observe(new Date(meta.serverTime));
      return data;
    },
    refetchInterval: MINUTE_MS,
  });

const isActive = ({ status }: SyncRun) => status === "queued" || status === "running";

/** The run of the status. `null` if it is gone, for example after "Delete all data". */
const runQuery = (client: QueryClient, runId: string) =>
  queryOptions({
    ...NETWORK,
    queryKey: ["sync-runs", runId],
    queryFn: async ({ signal }) => {
      const run = await readRun(runId, signal);
      // Only the status says how old the data is now, and whether another run has started.
      if (!run || !isActive(run)) void client.invalidateQueries({ queryKey: SYNC_STATUS });
      return run;
    },
    refetchInterval: ({ state: { data } }) =>
      data === undefined || (data && isActive(data)) ? RUN_MS : false,
  });

async function readRun(runId: string, signal: AbortSignal): Promise<SyncRun | null> {
  try {
    const path = { runId };
    return (await callApi("get", "/api/v1/sync-runs/{runId}", { path, signal })).data;
  } catch (error) {
    if (error instanceof ApiError && error.code === "not_found") return null;
    throw error;
  }
}

/** What `FreshnessIndicator` shows for all apps together. */
export interface GlobalFreshness {
  readonly state: Schemas["Freshness"]["state"] | "unavailable";
  readonly syncedAt?: Date | null;
  readonly progress?: { done: number; total: number };
}

/**
 * The age of the oldest visible app (R-036), or the progress of a running import (R-005). `null` before the
 * first answer.
 */
export function useFreshness(): GlobalFreshness | null {
  const client = useQueryClient();
  const status = useQuery(statusQuery(useServerClock()));
  const activeRun = status.data?.activeRun ?? null;
  const run = useQuery({
    ...runQuery(client, activeRun?.id ?? ""),
    enabled: activeRun !== null,
  });
  if (!status.data) return status.isError ? { state: "unavailable" } : null;
  const progress = progressOf(status.data, run.isError ? null : run.data);
  return status.isError ? lastKnown(status.data) : { ...ageOf(status.data), ...progress };
}

function ageOf({ global: { state, lastSyncedAt } }: SyncStatus) {
  return { state, syncedAt: lastSyncedAt === null ? null : new Date(lastSyncedAt) };
}

function progressOf({ activeRun }: SyncStatus, run: SyncRun | null | undefined) {
  if (activeRun?.kind !== "import") return undefined;
  const { total, done } = run
    ? { total: run.total, done: run.succeeded + run.failed }
    : { total: activeRun.total, done: activeRun.finished };
  return { state: "syncing", progress: { done, total } } as const;
}

/** Without an answer, an age is still true and grows. What happens now is unknown, and never guessed. */
function lastKnown(status: SyncStatus): GlobalFreshness {
  const age = ageOf(status);
  const isGuess = status.activeRun?.kind === "import" || !age.syncedAt || age.state === "syncing";
  return isGuess ? { state: "unavailable" } : age;
}
