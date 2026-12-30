import {
  type ComponentType,
  type RefObject,
  useCallback,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import { useTranslations } from "next-intl";
import { InboxItem, type InboxItemData } from "@/components/devboard/inbox-item";
import { Button } from "@/components/ui/button";
import { callApi } from "@/platform/http/client";
import { useDismissals } from "../slots/dismiss";
import { LoadFailure } from "../states/load-failure";
import { useListFocus } from "./use-list-focus";
import { type LoadRowWindow, useRows } from "./use-rows";
import { useSavedPlace } from "./use-saved-place";
import { useSteadyRows } from "./use-steady-rows";

/** Parts of the overview that its lists share. A feature cannot take them itself, so the page hands them over. */
export interface ListParts {
  loadRowWindow: LoadRowWindow;
  /** Shows nothing, and keeps the rows of a short list in place when one above them grows. */
  ScrollAnchor: ComponentType<{ listRef: RefObject<HTMLElement | null>; isOn: boolean }>;
}

export interface ItemsProps extends ListParts {
  items: readonly InboxItemData[];
  hasMore: boolean;
  isLoadingMore: boolean;
  /** The further page that was asked for last did not come. */
  hasMoreFailed: boolean;
  /** Whether it has come. */
  onMore: () => Promise<boolean>;
}

/** What waits, longest first. The rows are the same elements in a short list and in a long one. */
export function Items({
  items,
  hasMore,
  isLoadingMore,
  hasMoreFailed,
  onMore,
  loadRowWindow,
  ScrollAnchor,
}: ItemsProps) {
  const t = useTranslations("inbox");
  const listRef = useRef<HTMLUListElement>(null);
  const ids = useMemo(() => items.map(({ id }) => id), [items]);
  const byId = useMemo(() => new Map(items.map((item) => [item.id, item])), [items]);

  /** Stays until the next try. The list itself can load again meanwhile. */
  const [showsFailure, setShowsFailure] = useState(false);
  const moreRef = useRef<HTMLDivElement>(null);
  // The message pushes the button down. Who has just pressed it must still see it.
  useLayoutEffect(() => {
    if (!showsFailure || !moreRef.current) return;
    const { top, bottom } = moreRef.current.getBoundingClientRect();
    if (bottom > 0 && top < window.innerHeight) {
      moreRef.current.scrollIntoView({ block: "nearest", behavior: "instant" });
    }
  }, [showsFailure]);
  const loadMore = async () => setShowsFailure(!(await onMore()));

  const isSearching = useSavedPlace({
    ...{
      listRef,
      ids,
      hasMore,
      isLoading: isLoadingMore,
      hasFailed: hasMoreFailed || showsFailure,
    },
    loadMore: () => void loadMore(),
  });
  const view = useRows({ ids, listRef, loadRowWindow, isWaiting: isSearching });
  const { RowWindow, windowProps } = view;
  useSteadyRows(listRef, ids);
  const focus = useListFocus({
    ...{ listRef, ids, hasMore, isLoadingMore, hasMoreFailed },
    keep: view.setFocusedId,
  });
  const { onDismiss, onRestore, leaving } = useDismissals();

  const reportOpened = useCallback(
    (id: string) => {
      const item = byId.get(id);
      if (!item) return;
      const fields = { appId: item.app.id, kind: item.kind };
      // It only counts openings. The owner can do nothing about a failure.
      callApi("post", "/api/v1/usage-events", {
        body: { event: "inbox_item_opened", fields },
      }).catch(() => undefined);
    },
    [byId],
  );

  return (
    <>
      <ul
        ref={listRef}
        data-slot="inbox-list"
        className="flex flex-col gap-3 md:gap-0"
        style={view.after > 0 ? { paddingBottom: view.after } : undefined}
        onFocus={(event) => {
          focus.onFocus(event);
          view.keep(event);
        }}
        onBlur={focus.onBlur}
      >
        {view.rows.map(({ id, index, before }) => {
          const item = byId.get(id);
          return (
            item && (
              <InboxItem
                key={id}
                ref={view.measure}
                item={item}
                data-item={id}
                data-index={index}
                // A screen reader would count only the rows that are in the page.
                {...(view.isWindowed && {
                  "aria-posinset": index + 1,
                  "aria-setsize": ids.length,
                })}
                style={before > 0 ? { marginTop: before } : undefined}
                onOpen={reportOpened}
                isLeaving={leaving.has(id)}
                {...(onDismiss && { onDismiss })}
                {...(onRestore && { onRestore })}
              />
            )
          );
        })}
      </ul>
      {RowWindow && windowProps && <RowWindow key={view.windowKey} {...windowProps} />}
      <ScrollAnchor listRef={listRef} isOn={!RowWindow} />
      {hasMore && (
        <div ref={moreRef} className="mt-4 flex flex-col items-start gap-4" {...focus.more}>
          {showsFailure && (
            <LoadFailure
              isRetrying={isLoadingMore}
              onRetry={() => {
                focus.beforeMore();
                void loadMore();
              }}
            />
          )}
          <Button
            variant="outline"
            loading={isLoadingMore}
            onClick={() => {
              focus.beforeMore();
              setShowsFailure(false);
              void loadMore();
            }}
            className="max-md:h-(--density-control-lg) max-md:w-full"
          >
            {t("loadMore")}
          </Button>
        </div>
      )}
    </>
  );
}
