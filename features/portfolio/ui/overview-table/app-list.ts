import type { components } from "@/platform/http/api-types.gen";
import { callApi } from "@/platform/http/client";
import type { OverviewApp } from "./view";

type SyncRun = components["schemas"]["SyncRun"];

/** The refresh that the owner has started, while it is active. */
export interface Refresh {
  readonly runId: string;
  /** The apps that it syncs now. */
  readonly appIds: readonly string[];
}

export interface AppList {
  /** Every visible app in the default order of R-013. */
  readonly apps: readonly OverviewApp[];
  readonly refresh: Refresh | null;
  readonly serverTime: string;
}

/** `null` if the run has ended: then the list alone says how each app is. */
export function refreshOf({ id, status, items }: SyncRun): Refresh | null {
  if (status !== "queued" && status !== "running") return null;
  const appIds = items.flatMap((item) =>
    item.status === "running" && item.appId ? [item.appId] : [],
  );
  return { runId: id, appIds };
}

/** Reads the list again, and the run that was active when it was read before. */
export async function loadAppList(runId?: string, signal?: AbortSignal): Promise<AppList> {
  const [list, refresh] = await Promise.all([
    readEveryApp(signal),
    runId === undefined ? null : readRefresh(runId, signal),
  ]);
  return { ...list, refresh };
}

async function readEveryApp(signal?: AbortSignal) {
  const first = await readPages(signal);
  // An app moved to a page that was read before. Only once, or a list that keeps changing would never end.
  const { apps, serverTime } = first.apps.length < first.total ? await readPages(signal) : first;
  return { apps, serverTime };
}

async function readPages(signal?: AbortSignal) {
  const apps = new Map<string, OverviewApp>();
  let cursor: string | undefined;
  for (;;) {
    const { data, meta } = await callApi("get", "/api/v1/apps", { query: { cursor }, signal });
    for (const app of data) {
      // An app that moved between two pages comes twice, and the later place is the newer one.
      apps.delete(app.id);
      apps.set(app.id, app);
    }
    if (meta.nextCursor === null) {
      return { apps: [...apps.values()], total: meta.total, serverTime: meta.serverTime };
    }
    cursor = meta.nextCursor;
  }
}

/** Without an answer the rows read what the list says, and the next load does not ask again. */
async function readRefresh(runId: string, signal?: AbortSignal): Promise<Refresh | null> {
  try {
    const { data } = await callApi("get", "/api/v1/sync-runs/{runId}", {
      path: { runId },
      signal,
    });
    return refreshOf(data);
  } catch {
    return null;
  }
}
