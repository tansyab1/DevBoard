"use client";

import { useQueryClient } from "@tanstack/react-query";
import { Suspense } from "react";
import { searchApps } from "@/features/portfolio/domain/search";
import type { AppList } from "@/features/portfolio/ui/overview-table/app-list";
import { useAppList, useServerAnswers } from "@/features/portfolio/ui/overview-table/use-app-list";
import { useRestoredApp } from "@/features/portfolio/ui/restored-app";
import { useHideApp, useUnhideApp } from "@/features/portfolio/ui/use-hide-app";
import { AppsSettings } from "@/features/settings/ui/apps/apps-settings";
import { type HiddenFacts, useHiddenApps } from "./use-hidden-apps";

const IMPORT = "/onboarding?step=scope";

/** The browser asks for the list, as the other pages of the settings do. */
const NOT_READ: Promise<AppList | null> = Promise.resolve(null);

/** Joins the page of the settings with the lists and with "Hide" of the overview. */
export function Apps({ facts }: { facts: HiddenFacts }) {
  return (
    <Suspense fallback={<Loading />}>
      <Lists facts={facts} />
    </Suspense>
  );
}

const LOADING = { items: undefined, hasFailed: false, onRetry: () => {} };
const Loading = () => (
  <AppsSettings
    visible={{ apps: LOADING, search: (apps) => apps, onHide: () => {}, importHref: IMPORT }}
    hidden={{ apps: LOADING, onUnhide: () => {}, onPurged: () => {}, onOutdated: () => {} }}
  />
);

function Lists({ facts }: { facts: HiddenFacts }) {
  const client = useQueryClient();
  const visible = useAppList(NOT_READ);
  useServerAnswers(NOT_READ, visible.data);
  const hidden = useHiddenApps(facts);
  const [hide, unhide] = [useHideApp(), useUnhideApp()];
  const [restoredId, onFocused] = useRestoredApp();

  return (
    <AppsSettings
      visible={{
        apps: {
          items: visible.data?.apps,
          hasFailed: visible.isError && !visible.data,
          onRetry: () => void visible.refetch(),
        },
        search: searchApps,
        onHide: hide,
        restored: restoredId === undefined ? undefined : { id: restoredId, onFocused },
        importHref: IMPORT,
      }}
      hidden={{
        apps: { items: hidden.apps, hasFailed: hidden.hasFailed, onRetry: hidden.reload },
        onUnhide: unhide,
        onPurged: ({ id }) => {
          hidden.remove(id);
          void client.invalidateQueries();
        },
        onOutdated: () => void client.invalidateQueries(),
      }}
    />
  );
}
