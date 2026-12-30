import { type FocusEvent, type RefObject, useLayoutEffect, useRef } from "react";
import { focusHeading, focusRow, rowOf } from "./rows-in-page";

export interface ListFocusOptions {
  readonly listRef: RefObject<HTMLElement | null>;
  readonly ids: readonly string[];
  /** Whether "Load more" shows. */
  readonly hasMore: boolean;
  readonly isLoadingMore: boolean;
  readonly hasMoreFailed: boolean;
  /** Keeps the row of this item in the page. */
  readonly keep: (id: string) => void;
}

/** The window loses the focus too when the owner opens another one. The element gets it back later. */
const hasLeft = ({ currentTarget, target }: FocusEvent) =>
  document.activeElement !== target && currentTarget.isConnected;

/**
 * No key press ends in an empty place: if the row with the focus leaves, the next one takes the focus, or the one
 * before it. After "Load more" it is the first new row, because the button is far below then, or gone. If the
 * button goes without a new row, it is the last one.
 */
export function useListFocus(options: ListFocusOptions) {
  const { listRef, ids, hasMore, isLoadingMore, hasMoreFailed, keep } = options;
  const lastIds = useRef(ids);
  const focused = useRef<string>(undefined);
  const isOnMore = useRef(false);
  /** The IDs from before "Load more", until its page is there. */
  const known = useRef<ReadonlySet<string>>(undefined);
  const wasLoading = useRef(isLoadingMore);
  /** The row to focus. In a long list, it comes with the next window. */
  const goal = useRef<string>(undefined);

  // A row can have had the focus before this page could notice it.
  useLayoutEffect(() => {
    const { activeElement: active } = document;
    if (active && listRef.current?.contains(active)) focused.current = idAround(active);
  }, [listRef]);

  useLayoutEffect(() => {
    const before = lastIds.current;
    lastIds.current = ids;
    const newcomer = known.current && ids.find((id) => !known.current?.has(id));
    const { current: last } = focused;
    const hasLost = last !== undefined && before !== ids && !ids.includes(last);
    const instead = hasLost ? neighbourOf(last, before, new Set(ids)) : undefined;
    const next = newcomer ?? (isOnMore.current && !hasMore ? ids.at(-1) : instead);
    // The page has come, or it has failed. What a sync brings later is not the answer to "Load more".
    if (!isLoadingMore && (wasLoading.current || hasMoreFailed)) known.current = undefined;
    wasLoading.current = isLoadingMore;
    if (next !== undefined) {
      goal.current = next;
      known.current = undefined;
      isOnMore.current = false;
      keep(next);
    }
    const row = rowOf(listRef.current, goal.current);
    if (!row) return;
    goal.current = undefined;
    focusRow(row);
  });

  // The last row leaves together with the list, and so does the button.
  useLayoutEffect(() => {
    const list = listRef.current;
    return () => {
      if (!isOnMore.current && !list?.contains(document.activeElement)) return;
      queueMicrotask(() => {
        if (document.activeElement === document.body) focusHeading();
      });
    };
  }, [listRef]);

  return {
    onFocus: ({ target }: FocusEvent) => {
      focused.current = idAround(target);
    },
    onBlur: (event: FocusEvent) => {
      if (hasLeft(event)) focused.current = undefined;
    },
    /** Before "Load more" or its "Retry". */
    beforeMore: () => void (known.current = new Set(ids)),
    /** For what is around these two buttons. */
    more: {
      onFocus: () => void (isOnMore.current = true),
      onBlur: (event: FocusEvent) => {
        if (!hasLeft(event)) return;
        isOnMore.current = false;
        known.current = undefined;
      },
    },
  };
}

const idAround = (element: Element) => element.closest<HTMLElement>("[data-item]")?.dataset.item;

function neighbourOf(id: string, before: readonly string[], left: ReadonlySet<string>) {
  const place = before.indexOf(id);
  const isLeft = (each: string) => left.has(each);
  return before.slice(place).find(isLeft) ?? before.slice(0, place).findLast(isLeft);
}
