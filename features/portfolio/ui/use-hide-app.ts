"use client";

import { type QueryClient, useQueryClient } from "@tanstack/react-query";
import { useTranslations } from "next-intl";
import { useCallback } from "react";
import { toast } from "@/components/ui/sonner";
import { ApiError, callApi, NoAnswerError } from "@/platform/http/client";
import type { AppList } from "./overview-table/app-list";
import { loadUnseenList } from "./overview-table/use-app-list";
import type { OverviewApp } from "./overview-table/view";
import { focusRestoredApp } from "./restored-app";
import {
  APP_LIST,
  changed,
  newestChanges,
  VISIBILITY,
  type VisibilityChange,
} from "./visibility-changes";

const SERVER_ERROR = 500;

/** What the message says of an app that is back: after "Undo", or after "Unhide" at any later time. */
type Restored = "restored" | "restoredAndSyncing";

/** Shows a change at once, sends it, and takes it back if it fails. The page may be gone by then. */
function useChange() {
  const client = useQueryClient();
  const t = useTranslations("appActions");
  const common = useTranslations("common");

  return useCallback(
    (first: VisibilityChange, restored: Restored = "restored") => {
      const { app } = first;
      const name = `${app.owner}/${app.name}`;

      const showDone = (change: VisibilityChange) =>
        replaceMessage(
          app.id,
          change.visibility === "hidden"
            ? toast.success(t("hidden", { app: name }), {
                action: {
                  label: common("undo"),
                  onClick: () => void run({ ...change, visibility: "visible" }),
                },
              })
            : toast.success(t(restored, { app: name })),
        );

      const run = async (change: VisibilityChange) => {
        const isHide = change.visibility === "hidden";
        client.setQueryData<AppList>(APP_LIST, (list) => list && changed(list, change));
        showDone(change);
        // Its row is not there yet after "Unhide", and the focus goes on in the other list.
        if (!isHide && restored === "restored") focusRestoredApp(app.id);

        const reversed = newestChanges(client).get(app.id);
        const error = await send(client, change);
        // A newer request for this app says how it ends. Without a session, the page is being left.
        if (error === "superseded" || isSignedOut(error)) return;
        if (!error) return void client.invalidateQueries();

        // What this was to reverse has failed too, so the app is probably as the owner wants it.
        const isThereAlready =
          reversed?.state.status === "error" &&
          reversed.state.variables?.visibility !== change.visibility;
        if (!isThereAlready) {
          // First in the list if nobody knows its place: the server may not say it now.
          const before = change.before ?? [];
          const back = { ...change, before, visibility: isHide ? "visible" : "hidden" } as const;
          client.setQueryData<AppList>(APP_LIST, (list) => list && changed(list, back));
          focusRestoredApp(undefined);
        }
        replaceMessage(
          app.id,
          toast.error(t(isHide ? "hideFailed" : "unhideFailed", { app: name }), {
            action: { label: common("retry"), onClick: () => void run(change) },
          }),
        );

        const newest = newestChanges(client).get(app.id);
        const canBeDone = isThereAlready || isResultUnknown(error);
        await Promise.all([client.invalidateQueries(), canBeDone && loadUnseenList(client)]);
        if (newest !== newestChanges(client).get(app.id)) return;
        const isListNew = client.getQueryState(APP_LIST)?.isInvalidated === false;
        if (!canBeDone || !isListNew) return;
        if (visibilityNow(client, app.id) !== change.visibility) return;
        showDone(change);
      };

      void run(first);
    },
    [client, t, common],
  );
}

/**
 * Hides an app at once, with "Undo" for 10 seconds (R-007). The caller moves the focus before, because the
 * row is gone after it.
 */
export function useHideApp(): (app: OverviewApp) => void {
  const client = useQueryClient();
  const change = useChange();

  return useCallback(
    (app) => {
      const ids = client.getQueryData<AppList>(APP_LIST)?.apps.map(({ id }) => id) ?? [];
      const place = ids.indexOf(app.id);
      const before = place < 0 ? undefined : ids.slice(0, place);
      change({ app, visibility: "hidden", before });
    },
    [client, change],
  );
}

/** Unhides an app that was hidden at any time (R-007). Its place in the overview comes from the server. */
export function useUnhideApp(): (app: OverviewApp) => void {
  const change = useChange();
  return useCallback(
    (app) => change({ app, visibility: "visible", before: undefined }, "restoredAndSyncing"),
    [change],
  );
}

/**
 * Requests for the same app wait for each other, so "Undo" never overtakes a slow hide. One that still waits
 * when the page goes away is sent then. The server can work on both at once, so if the hide ends last there,
 * the app stays hidden.
 */
async function send(client: QueryClient, change: VisibilityChange) {
  const { id } = change.app;
  const mutation = client
    .getMutationCache()
    .build<unknown, Error, VisibilityChange, unknown>(client, {
      mutationKey: VISIBILITY,
      // The page of a hidden app can come back from the cache of the router at any time.
      gcTime: Infinity,
      scope: { id: `${VISIBILITY.join()}:${id}` },
      // Without a connection it fails at once. It would wait else, and nobody would hear of it.
      networkMode: "always",
      mutationFn: () => patch(change),
    });
  const leave = () => {
    const isNewest = newestChanges(client).get(id) === mutation;
    // Nobody is there to hear how it ends.
    if (isNewest && mutation.state.isPaused) patch(change).catch(() => undefined);
  };
  window.addEventListener("pagehide", leave);
  const error = await mutation.execute(change).then(
    () => undefined,
    (reason: Error) => reason,
  );
  window.removeEventListener("pagehide", leave);
  return newestChanges(client).get(id) === mutation ? error : "superseded";
}

/** Goes on when the page goes away. The owner has seen the message that it is done. */
const patch = ({ app, visibility }: VisibilityChange) =>
  callApi("patch", "/api/v1/apps/{appId}", {
    path: { appId: app.id },
    body: { visibility },
    keepalive: true,
  });

/** Without an answer, or after a fault of its own, the server can have done it all the same. */
const isResultUnknown = (error: Error) =>
  error instanceof NoAnswerError || (error instanceof ApiError && error.status >= SERVER_ERROR);

const isSignedOut = (error: Error | undefined) =>
  error instanceof ApiError && error.code === "unauthenticated";

/** Without a list, nobody knows. */
function visibilityNow(client: QueryClient, id: string): OverviewApp["visibility"] | undefined {
  const list = client.getQueryData<AppList>(APP_LIST);
  return list && (list.apps.some((app) => app.id === id) ? "visible" : "hidden");
}

/** The message of each app that shows now. An older one would say the opposite. */
const messages = new Map<string, string | number>();

function replaceMessage(id: string, message: string | number): void {
  const old = messages.get(id);
  if (old !== undefined) toast.dismiss(old);
  messages.set(id, message);
}
