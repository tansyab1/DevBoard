"use client";

import {
  defaultRangeExtractor,
  type Range,
  useWindowVirtualizer,
  windowScroll,
} from "@tanstack/react-virtual";
import { type RefObject, useCallback, useLayoutEffect, useRef, useState } from "react";
import { heightOfBars, SMALLEST_MOVE } from "./scroll-place";
import { mountedRows, NEIGHBOURS } from "./mounted-rows";

export interface RowWindowOptions {
  /** One per row, in the order of the list. */
  readonly ids: readonly string[];
  /** The likely height of a row in px, until it is measured. */
  readonly estimate: (index: number) => number;
  /** The element that holds the rows. Each row needs `data-index`. */
  readonly listRef: RefObject<HTMLElement | null>;
  /** Its row and those beside it stay. */
  readonly focusedId?: string | undefined;
  /** The place of the list in the page in px, before the first measurement. */
  readonly top: number;
  /** The space in px that the style leaves between two rows. */
  readonly gap?: number | undefined;
}

export interface WindowedRow {
  readonly index: number;
  readonly id: string;
  /** The height in px of the rows that are left out before this one, with their gaps. */
  readonly before: number;
}

export interface RowWindow {
  readonly rows: readonly WindowedRow[];
  /** The height in px of the rows that are left out at the end. */
  readonly after: number;
  /** The `ref` of each row. */
  readonly measure: (row: HTMLElement | null) => void;
}

/**
 * The rows that must be in the page. When rows grow, what the reader sees stays in place: see
 * docs/spikes/overview-table.md for the reasons. `main` needs `overflow-anchor: none`,
 * or the browser corrects a second time, by any element around the list.
 */
export function useRowWindow({
  ids,
  estimate,
  listRef,
  focusedId,
  top: firstTop,
  gap = 0,
}: RowWindowOptions): RowWindow {
  const [top, setTop] = useState(firstTop);
  const focused = focusedId === undefined ? -1 : ids.indexOf(focusedId);

  const virtualizer = useWindowVirtualizer<HTMLElement>({
    count: ids.length,
    estimateSize: estimate,
    getItemKey: useCallback((index: number) => String(ids[index]), [ids]),
    overscan: NEIGHBOURS,
    scrollMargin: top,
    gap,
    // This part starts in a page that is open, and may be scrolled.
    initialRect: { width: window.innerWidth, height: window.innerHeight },
    initialOffset: () => window.scrollY,
    // The library starts with a scroll to where the page is. WebKit scrolls to a new focus some frames
    // later, and any scroll before that cancels it, so the focus would stay out of sight.
    scrollToFn: (offset, options, instance) => {
      if (offset + (options.adjustments ?? 0) !== window.scrollY) {
        windowScroll(offset, options, instance);
      }
    },
    rangeExtractor: useCallback(
      (range: Range) => mountedRows(defaultRangeExtractor(range), range.count, focused),
      [focused],
    ),
    measureElement: (row, entry, { options, indexFromElement }) => {
      // The library would round it, and a hidden row has none.
      const height = entry?.borderBoxSize[0]?.blockSize ?? row.getBoundingClientRect().height;
      return height > 0 ? height : options.estimateSize(indexFromElement(row));
    },
  });

  // The same object for the life of the list. The library has no other way to set these two fields.
  const engine = useRef(virtualizer);

  useLayoutEffect(() => {
    // The library alone corrects only for rows above the window, not for those behind the bars.
    engine.current.shouldAdjustScrollPositionOnItemSizeChange = (row, _change, { scrollOffset }) =>
      row.end <= Number(scrollOffset) + heightOfBars();
  }, []);

  useLayoutEffect(() => {
    const list = listRef.current;
    const page = list?.closest("main");
    if (!list || !page) return;

    let last: number | undefined;
    const follow = () => {
      if (list.getClientRects().length === 0) {
        last = undefined;
        return;
      }
      const next = list.getBoundingClientRect().top + window.scrollY;
      if (last !== undefined && Math.abs(next - last) < SMALLEST_MOVE) return;
      if (last !== undefined && window.scrollY > last) {
        // Something above the list has grown.
        window.scrollBy({ top: next - last, behavior: "instant" });
        // Or the library would go back to the place that it read last.
        engine.current.scrollOffset = window.scrollY;
      }
      last = next;
      setTop(next);
    };
    follow();
    const observer = new ResizeObserver(follow);
    observer.observe(page);
    return () => observer.disconnect();
  }, [listRef]);

  const items = virtualizer.getVirtualItems();
  const rows = items.map(({ index, key, start }, position) => ({
    index,
    id: String(key),
    before: position === 0 ? start - top : start - (items[position - 1]?.end ?? top) - gap,
  }));
  const after = virtualizer.getTotalSize() + top - (items.at(-1)?.end ?? top);
  return { rows, after, measure: virtualizer.measureElement };
}
