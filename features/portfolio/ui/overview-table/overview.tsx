"use client";

import { useTranslations } from "next-intl";
import { Suspense, useCallback, useEffect, useId, useMemo } from "react";
import { FreshnessIndicator } from "@/components/devboard/freshness-indicator";
import { focusHeading, useRestoredApp } from "../restored-app";
import { Cards } from "../slots/cards";
import { States } from "../slots/states";
import { Strip } from "../slots/strip";
import { Toolbar } from "../slots/toolbar";
import type { AppList } from "./app-list";
import { OverviewTable } from "./overview-table";
import { TableSkeleton } from "./table-skeleton";
import { useAppList, useServerAnswers } from "./use-app-list";
import { useOverviewViewed, useVisitStart } from "./use-overview-viewed";
import type { ListFacts, OverviewApp, OverviewView } from "./view";
import "./overview-table.css";

export interface OverviewProps {
  /** What the server has read for this page, or `null` if it could not read it. */
  initial: Promise<AppList | null>;
}

/** S2. The heading and the header row show at once, and the apps as soon as they are read. */
export function Overview({ initial }: OverviewProps) {
  const t = useTranslations("overview");
  const start = useVisitStart();

  return (
    <div className="flex flex-col gap-6">
      <div className="flex min-h-7 flex-wrap items-center justify-between gap-x-4 gap-y-1">
        <div className="flex flex-wrap items-baseline gap-x-3">
          <h1>{t("heading")}</h1>
          <Suspense>
            <AppCount initial={initial} />
          </Suspense>
        </div>
        <Suspense>
          <Age initial={initial} />
        </Suspense>
      </div>
      <Suspense fallback={<LoadingApps />}>
        <Apps initial={initial} start={start} />
      </Suspense>
    </div>
  );
}

function AppCount({ initial }: OverviewProps) {
  const t = useTranslations("overview");
  const { data } = useAppList(initial);
  if (!data) return null;
  return <p className="text-muted-foreground">{t("appCount", { count: data.apps.length })}</p>;
}

/** The age of the oldest data. An app that was never synced says so in its row. */
function Age({ initial }: OverviewProps) {
  const { data } = useAppList(initial);
  const oldest = data?.apps.flatMap(({ freshness }) => freshness.lastSyncedAt ?? []).toSorted()[0];
  if (!oldest) return null;
  return <FreshnessIndicator state="fresh" syncedAt={new Date(oldest)} />;
}

function LoadingApps() {
  return (
    <>
      <Strip />
      <Toolbar>
        {(view) => (
          <ListRegion layout={view.layout} isBusy cards={<Cards />} table={<TableSkeleton />} />
        )}
      </Toolbar>
    </>
  );
}

function Apps({ initial, start }: OverviewProps & { start: number }) {
  const { data, isError, refetch } = useAppList(initial);
  useServerAnswers(initial, data);
  useOverviewViewed(start, data?.apps.length);

  const loadAgain = useCallback(() => void refetch(), [refetch]);
  const [restoredId, onFocused] = useRestoredApp();
  // Its row comes one step after the wish.
  const isBack = data?.apps.some(({ id }) => id === restoredId) ?? false;
  useEffect(() => {
    // A filter leaves out every app, so there is no list that could focus it.
    if (!isBack || document.querySelector("[data-slot=overview-list]")) return;
    focusHeading();
    onFocused();
  }, [isBack, onFocused]);

  const facts = useMemo<ListFacts>(
    () => ({
      appCount: data?.apps.length ?? 0,
      highestScore: highestScoreOf(data?.apps ?? []),
      refreshingApps: new Set(data?.refresh?.appIds),
      onOtherScore: loadAgain,
      restored: isBack && restoredId !== undefined ? { id: restoredId, onFocused } : undefined,
    }),
    [data, loadAgain, isBack, restoredId, onFocused],
  );

  if (!data) {
    if (!isError) return <LoadingApps />;
    return <States state="failed" onRetry={loadAgain} />;
  }
  if (data.apps.length === 0) return <States state="empty" />;
  return (
    <>
      <Strip apps={data.apps} />
      <Toolbar apps={data.apps}>
        {(view) => (
          <ListRegion
            layout={view.layout}
            cards={<Cards view={view} facts={facts} />}
            table={<OverviewTable view={view} facts={facts} />}
          />
        )}
      </Toolbar>
    </>
  );
}

/** Where the bar beside a score is full: at the highest score of all visible apps. */
const highestScoreOf = (apps: readonly OverviewApp[]): number =>
  apps.reduce((highest, { attention }) => Math.max(highest, attention.score), 0);

/** Holds both forms of the list. `overview-table.css` shows the one that has room. */
function ListRegion({
  layout,
  isBusy = false,
  cards,
  table,
}: {
  layout: OverviewView["layout"];
  isBusy?: boolean;
  cards: React.ReactNode;
  table: React.ReactNode;
}) {
  const t = useTranslations("overview");
  const heading = useId();

  return (
    <section aria-labelledby={heading} aria-busy={isBusy}>
      <h2 id={heading} className="sr-only">
        {t("apps")}
      </h2>
      <div data-slot="overview-list">
        <div data-view={layout}>
          <div data-slot="overview-cards">{cards}</div>
          <div data-slot="overview-table">{table}</div>
        </div>
      </div>
    </section>
  );
}
