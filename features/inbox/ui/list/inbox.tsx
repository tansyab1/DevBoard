"use client";

import { useTranslations } from "next-intl";
import { type ReactNode, Suspense, useEffect, useId, useRef, useState } from "react";
import { InboxItemSkeleton } from "@/components/devboard/inbox-item-skeleton";
import { FilterBar } from "../filters/filter-bar";
import { type InboxFilters, isNarrowed, NO_FILTERS, writeFilters } from "../filters/filters";
import { useFilterApps } from "../filters/use-filter-apps";
import { useFilters } from "../filters/use-filters";
import { ResponseTime } from "../slots/response-time";
import { States } from "../slots/states";
import { type Initial, nextPageOf, useInboxList, useShownCount } from "./inbox-query";
import { Items, type ListParts } from "./items";
import { LiveCount } from "./live-count";
import { type Freshness, NothingWaits, NoMatch } from "./nothing-here";
import { focusHeading } from "./rows-in-page";
import "./inbox-list.css";

/** R-028. */
const SKELETONS = 8;

export interface InboxProps extends ListParts {
  /** What the server has read for this page, or `null` if it could not. */
  initial: Initial;
  /** `null` until the sync status is known. */
  freshness: Freshness | null;
}

/** S4. The heading and the filters show at once, and the items as soon as they are read. */
export function Inbox({ initial, freshness, ...parts }: InboxProps) {
  const t = useTranslations("inbox");
  const { filters, choose } = useFilters();
  const apps = useFilterApps(initial);
  const barRef = useRef<HTMLDivElement>(null);
  const [count, setCount] = useState<number>();

  const clear = () => {
    choose({ app: undefined, type: undefined, ...NO_FILTERS });
    focusFirstControl(barRef.current);
  };

  return (
    <div className="flex flex-col gap-6">
      <div className="flex min-h-7 flex-wrap items-baseline gap-x-3 gap-y-1">
        <h1>{t("heading")}</h1>
        {count !== undefined && (
          <p className="text-muted-foreground">{t("itemCount", { count })}</p>
        )}
      </div>
      <div className="grid gap-6 lg:grid-cols-12">
        <div className="empty:hidden lg:order-last lg:col-span-3">
          <ResponseTime />
        </div>
        <div className="flex min-w-0 flex-col gap-4 lg:col-span-9">
          <FilterBar ref={barRef} filters={filters} apps={apps} count={count} onChoose={choose} />
          <Suspense fallback={<Region isBusy />}>
            <List
              initial={initial}
              filters={filters}
              freshness={freshness}
              onCount={setCount}
              onClear={clear}
              {...parts}
            />
          </Suspense>
        </div>
      </div>
    </div>
  );
}

interface ListProps extends InboxProps {
  filters: InboxFilters;
  /** The number to show, or nothing while it is not known or would claim too much. */
  onCount: (count: number | undefined) => void;
  onClear: () => void;
}

function List({ initial, filters, freshness, onCount, onClear, ...parts }: ListProps) {
  const t = useTranslations("inbox");
  const list = useInboxList(filters, initial);
  const { items, isError, isFetchNextPageError, hasNextPage, isFetchingNextPage } = list;
  const [retried, setRetried] = useState<InboxFilters>();
  const isRetrying = retried === filters;
  // Without a list, the query forgets its failure as soon as it tries again.
  const isMissing = !items && list.errorUpdateCount > 0;
  // `Items` says itself that a further page could not load. The query keeps that error while the list reloads,
  // but no longer says what it was for.
  const [pageError, setPageError] = useState<Error | null>(null);
  const isOfPage = isFetchNextPageError || list.error === pageError;
  const hasFailed = (isError && !isOfPage) || isMissing || isRetrying;
  const waiting = useShownCount(filters, list.total);

  const isEmpty = items?.length === 0;
  const isPlain = !isNarrowed(filters);
  // An app that was never synced can have items that nobody knows of.
  const isSynced = Boolean(freshness?.syncedAt);
  const claimsNothing = waiting === 0 && (!isSynced || (isEmpty && (isPlain || hasFailed)));
  const count = claimsNothing ? undefined : waiting;
  useEffect(() => onCount(count), [onCount, count]);

  const retry = async () => {
    setRetried(filters);
    await list.refetch();
    setRetried((now) => (now === filters ? undefined : now));
  };
  const [askedMore, setAskedMore] = useState<InboxFilters>();
  const isWanted = useRef<InboxFilters>(undefined);
  useEffect(() => () => void (isWanted.current = undefined), [filters]);
  const loadMore = async () => {
    isWanted.current = filters;
    setAskedMore(filters);
    const { error, isFetchNextPageError: isLost } = await nextPageOf(
      list,
      () => isWanted.current === filters,
    );
    setAskedMore((now) => (now === filters ? undefined : now));
    if (isLost) setPageError(error);
    return !isLost;
  };
  // All that was loaded can be dismissed while more waits. It loads after the last answer to that.
  const isNothing = isEmpty && !hasNextPage && !hasFailed;
  const isCaughtUp = isNothing && isPlain && isSynced;
  const text = isCaughtUp ? t("empty.heading") : count !== undefined && t("itemCount", { count });

  return (
    <>
      <States
        failure={
          hasFailed
            ? { hasItems: Boolean(items?.length), isRetrying, onRetry: () => void retry() }
            : undefined
        }
      />
      <LiveCount filters={filters} text={text || undefined} />
      <Region isBusy={!hasFailed && (!items || (isEmpty && (!freshness || hasNextPage)))}>
        {items && items.length > 0 && (
          <Items
            // Each list has its own place and its own rows.
            key={writeFilters("", filters)}
            items={items}
            hasMore={hasNextPage}
            isLoadingMore={isFetchingNextPage || askedMore === filters}
            hasMoreFailed={isFetchNextPageError}
            onMore={loadMore}
            {...parts}
          />
        )}
        {isNothing && freshness && (isPlain || !isSynced) && <NothingWaits freshness={freshness} />}
        {isNothing && isSynced && !isPlain && <NoMatch onClear={onClear} />}
      </Region>
    </>
  );
}

/** While it is busy, the skeletons stand for the items. */
function Region({ isBusy, children }: { isBusy: boolean; children?: ReactNode }) {
  const t = useTranslations("inbox");
  const heading = useId();

  return (
    <section aria-labelledby={heading} aria-busy={isBusy}>
      <h2 id={heading} className="sr-only">
        {t("items")}
      </h2>
      {isBusy ? (
        <ul className="flex flex-col gap-3 md:gap-0">
          {Array.from({ length: SKELETONS }, (_, index) => (
            <InboxItemSkeleton key={index} />
          ))}
        </ul>
      ) : (
        children
      )}
    </section>
  );
}

/** "Clear filters" goes away when it is pressed. Only one form of the filters shows and can take the focus. */
function focusFirstControl(bar: HTMLElement | null): void {
  for (const control of bar?.querySelectorAll("button") ?? []) {
    control.focus();
    if (document.activeElement === control) return;
  }
  focusHeading();
}
