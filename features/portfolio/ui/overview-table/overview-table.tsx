"use client";

import {
  type FocusEvent,
  type MouseEvent,
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import { focusHeading } from "../restored-app";
import { mountedRows } from "./mounted-rows";
import {
  likelyHeightOf,
  type OverviewTableProps,
  TableOfRows,
  type TableOfRowsProps,
} from "./table-of-rows";
import { useRowWindowPart } from "./use-row-window-part";
import { useScrollAnchor } from "./use-scroll-anchor";
import type { RowWindow } from "./use-row-window";
import { MOST_ROWS_WITHOUT_WINDOW, type OverviewApp } from "./view";

/** Enough for the first view of a large screen. */
const FIRST_ROWS = Array.from({ length: 30 }, (_, index) => index);

type Places = Pick<TableOfRowsProps, "rows" | "after">;

/**
 * The apps as a table. There is one table for every length and at every time, because another one would
 * replace all rows, and the focus and an open breakdown would go with them. Only the choice of the rows
 * changes: all of a short list, and of a long one those near the window.
 */
export function OverviewTable({ view, facts }: OverviewTableProps) {
  const { apps } = view;
  // Once: a list that grows while it is open must not lose the rows that the reader sees.
  const [isLong] = useState(facts.appCount > MOST_ROWS_WITHOUT_WINDOW);
  const listRef = useRef<HTMLTableSectionElement>(null);
  const [lastFocused, setFocusedId] = useState<string>();
  const { restored } = facts;
  // Its row must be in the page to take the focus.
  const focusedId = restored?.id ?? lastFocused;
  const [rowWindow, setRowWindow] = useState<RowWindow>();
  const { part, hasFailed } = useRowWindowPart(isLong, listRef, setFocusedId);

  const ids = useMemo(() => apps.map(({ id }) => id), [apps]);
  const estimate = useCallback((index: number) => likelyHeightOf(apps[index]), [apps]);
  const isWhole = !isLong || hasFailed;
  const places = isWhole
    ? allRows(apps)
    : rowWindow
      ? placesNow(rowWindow, ids)
      : firstPlaces(apps, ids.indexOf(focusedId ?? ""));
  useScrollAnchor(listRef, part === undefined);

  useEffect(() => {
    if (!restored) return;
    const links = document.querySelectorAll<HTMLElement>("tr[data-app] [data-slot=app-link]");
    const link = [...links].find(
      (each) => each.closest<HTMLElement>("[data-app]")?.dataset.app === restored.id,
    );
    const isLeftOut = !ids.includes(restored.id);
    // Its row comes with the next window.
    if (!link && !isLeftOut) return;
    if (link) link.focus();
    else focusHeading();
    restored.onFocused();
  }, [restored, ids, rowWindow]);

  const keep = useCallback(({ currentTarget, target }: FocusEvent | MouseEvent) => {
    // React tells the row also of what happens in its open breakdown, which stands elsewhere in the page.
    if (!(target instanceof Element && currentTarget.contains(target))) return;
    setFocusedId(target.closest<HTMLElement>("[data-app]")?.dataset.app);
  }, []);

  return (
    <>
      <TableOfRows
        view={view}
        facts={facts}
        rows={places.rows}
        after={places.after}
        holds={isWhole ? "all" : rowWindow ? "window" : "start"}
        listRef={listRef}
        rowRef={rowWindow?.measure}
        onKeep={isLong ? keep : undefined}
      />
      {part && (
        <part.RowWindow
          ids={ids}
          estimate={estimate}
          listRef={listRef}
          focusedId={focusedId}
          start={part.start}
          onChange={setRowWindow}
        />
      )}
    </>
  );
}

const allRows = (apps: readonly OverviewApp[]): Places => ({
  rows: apps.map((_app, index) => ({ index, before: 0 })),
  after: 0,
});

/**
 * A long list until its part is there. It has the height of all rows, so nothing jumps. A reader who scrolls
 * past the first rows in that time sees an empty place, for 3 seconds at most (`use-row-window-part.ts`).
 */
function firstPlaces(apps: readonly OverviewApp[], focused: number): Places {
  const heightOf = (from: number, to: number) =>
    apps.slice(from, to).reduce((sum, app) => sum + likelyHeightOf(app), 0);
  const indices = mountedRows(FIRST_ROWS, apps.length, focused);
  return {
    rows: indices.map((index, position) => ({
      index,
      before: heightOf((indices[position - 1] ?? -1) + 1, index),
    })),
    // The last rows are always there.
    after: 0,
  };
}

/**
 * The window follows a new list one step later, but before the paint. Until then the same apps stay in the
 * page, wherever they are now, so that the focus stays too.
 */
function placesNow({ rows, after }: RowWindow, ids: readonly string[]): Places {
  if (rows.every(({ id, index }) => ids[index] === id)) return { rows, after };
  const places = new Map(ids.map((id, index) => [id, index]));
  return {
    rows: rows
      .flatMap((row) => {
        const index = places.get(row.id);
        return index === undefined ? [] : [{ ...row, index }];
      })
      .toSorted((a, b) => a.index - b.index),
    after,
  };
}
