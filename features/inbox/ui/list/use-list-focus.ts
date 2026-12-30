import { type FocusEvent, type RefObject, useLayoutEffect, useRef } from "react";
import { focusHeading, focusRow, rowOf } from "./rows-in-page";

export interface ListFocusOptions {
  readonly listRef: RefObject<HTMLElement | null>;
  readonly ids: readonly string[];
  /** Keeps the row of this item in the page. */
  readonly keep: (id: string) => void;
}

/** The window loses the focus too when the owner opens another one. The element gets it back later. */
const hasLeft = ({ currentTarget, target }: FocusEvent) =>
  document.activeElement !== target && currentTarget.isConnected;

/**
 * No key press ends in an empty place: if the row with the focus leaves, the next one takes the focus, or the one
 * before it. After "Load more" it is the first new row, because the button is far below then, or gone.
 */
export function useListFocus({ listRef, ids, keep }: ListFocusOptions) {
  const lastIds = useRef(ids);
  const focused = useRef<string>(undefined);
  /** The IDs from before "Load more", while the button has the focus. */
  const known = useRef<ReadonlySet<string>>(undefined);
  /** The row to focus. In a long list, it comes with the next window. */
  const goal = useRef<string>(undefined);

  useLayoutEffect(() => {
    if (lastIds.current !== ids) {
      const before = lastIds.current;
      lastIds.current = ids;
      if (known.current && ids.length > known.current.size) {
        goal.current = ids.find((id) => !known.current?.has(id));
        known.current = undefined;
      } else if (focused.current !== undefined && !ids.includes(focused.current)) {
        goal.current = neighbourOf(focused.current, before, new Set(ids));
      }
      if (goal.current !== undefined) keep(goal.current);
    }
    const row = rowOf(listRef.current, goal.current);
    if (!row) return;
    goal.current = undefined;
    focusRow(row);
  });

  // The last row leaves together with the list.
  useLayoutEffect(() => {
    const list = listRef.current;
    return () => {
      if (!list?.contains(document.activeElement)) return;
      queueMicrotask(() => {
        if (document.activeElement === document.body) focusHeading();
      });
    };
  }, [listRef]);

  return {
    onFocus: ({ target }: FocusEvent) => {
      focused.current = target.closest<HTMLElement>("[data-item]")?.dataset.item;
    },
    onBlur: (event: FocusEvent) => {
      if (hasLeft(event)) focused.current = undefined;
    },
    /** For the button "Load more". */
    beforeMore: () => void (known.current = new Set(ids)),
    onMoreBlur: (event: FocusEvent) => {
      if (hasLeft(event)) known.current = undefined;
    },
  };
}

function neighbourOf(id: string, before: readonly string[], left: ReadonlySet<string>) {
  const place = before.indexOf(id);
  const isLeft = (each: string) => left.has(each);
  return before.slice(place).find(isLeft) ?? before.slice(0, place).findLast(isLeft);
}
