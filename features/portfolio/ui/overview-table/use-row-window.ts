"use client";

import { defaultRangeExtractor, type Range, useWindowVirtualizer } from "@tanstack/react-virtual";
import {
  type FocusEvent,
  type RefObject,
  useCallback,
  useLayoutEffect,
  useRef,
  useState,
} from "react";
import { heightOfBars, SMALLEST_MOVE } from "./scroll-place";
import { MOST_ROWS_WITHOUT_WINDOW } from "./view";

/**
 * Rows on each side of the focused one that stay, so that Tab and Shift+Tab always find the next. As many
 * stay beside the first and the last row, where the focus arrives from outside the list.
 */
const NEIGHBOURS = 5;
/** For the HTML of the server, which does not know the window. */
const SERVER_WINDOW = { width: 1_440, height: 900 };

export interface RowWindowOptions {
  /** One per row, in the order of the list. */
  readonly ids: readonly string[];
  /** The likely height of a row in px, until it is measured. */
  readonly estimate: (index: number) => number;
}

export interface WindowedRow {
  readonly index: number;
  readonly id: string;
  /** The height in px of the rows that are left out before this one. */
  readonly before: number;
}

export interface RowWindow<T extends HTMLElement> {
  /** For the element that holds the rows. */
  readonly listRef: RefObject<T | null>;
  /** For the same element. Each row needs `data-index`. */
  readonly onFocus: (event: FocusEvent<T>) => void;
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
export function useRowWindow<T extends HTMLElement>({
  ids,
  estimate,
}: RowWindowOptions): RowWindow<T> {
  const listRef = useRef<T>(null);
  const [top, setTop] = useState(0);
  const [focusedId, setFocusedId] = useState<string>();
  const focused = focusedId === undefined ? -1 : ids.indexOf(focusedId);

  const virtualizer = useWindowVirtualizer<HTMLElement>({
    count: ids.length,
    estimateSize: estimate,
    getItemKey: useCallback((index: number) => String(ids[index]), [ids]),
    overscan: NEIGHBOURS,
    scrollMargin: top,
    initialRect: SERVER_WINDOW,
    // The first render repeats the HTML of the server. The library reads the real place after it.
    initialOffset: undefined,
    rangeExtractor: useCallback((range: Range) => mountedRows(range, focused), [focused]),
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
  }, []);

  const onFocus = useCallback(
    ({ currentTarget, target }: FocusEvent<T>) => {
      // React tells the row also of the focus in its open breakdown, which stands elsewhere in the page.
      if (!currentTarget.contains(target)) return;
      const row = target.closest<HTMLElement>("[data-index]");
      setFocusedId(ids[Number(row?.dataset.index)]);
    },
    [ids],
  );

  const items = virtualizer.getVirtualItems();
  const rows = items.map(({ index, key, start }, position) => ({
    index,
    id: String(key),
    before: start - (items[position - 1]?.end ?? top),
  }));
  const after = virtualizer.getTotalSize() + top - (items.at(-1)?.end ?? top);
  return { listRef, onFocus, rows, after, measure: virtualizer.measureElement };
}

function mountedRows(range: Range, focused: number): number[] {
  const { count } = range;
  if (count <= MOST_ROWS_WITHOUT_WINDOW) return Array.from({ length: count }, (_, index) => index);
  const steps = Array.from({ length: 2 * NEIGHBOURS + 1 }, (_, step) => step - NEIGHBOURS);
  const kept = [0, count - 1, ...(focused < 0 ? [] : [focused])]
    .flatMap((row) => steps.map((step) => row + step))
    .filter((index) => index >= 0 && index < count);
  return [...new Set([...defaultRangeExtractor(range), ...kept])].toSorted((a, b) => a - b);
}
