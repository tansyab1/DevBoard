"use client";

import { memo, type RefObject, useCallback, useLayoutEffect, useState } from "react";
import { type RowWindow as Rows, useRowWindow } from "./use-row-window";

/** What the page is like when the window takes over. */
export interface Start {
  /** The place of the list in the page in px. */
  readonly top: number;
  /** The heights in px of the rows that are there already, by ID. */
  readonly heights: ReadonlyMap<string, number>;
}

export interface RowWindowProps {
  ids: readonly string[];
  estimate: (index: number) => number;
  listRef: RefObject<HTMLElement | null>;
  focusedId: string | undefined;
  start: Start;
  gap?: number | undefined;
  onChange: (rows: Rows) => void;
}

/**
 * Shows nothing: it only tells the table which rows to hold. So the table is the same before and after this
 * part has loaded, and no row is replaced. `memo`, or each answer to `onChange` would cause the next.
 */
export const RowWindow = memo(function RowWindow({
  ids,
  estimate,
  listRef,
  focusedId,
  start: { top, heights },
  gap,
  onChange,
}: RowWindowProps) {
  const likely = useCallback(
    (index: number) => heights.get(String(ids[index])) ?? estimate(index),
    [ids, estimate, heights],
  );
  const [first] = useState(top);
  const rows = useRowWindow({ ids, estimate: likely, listRef, focusedId, top: first, gap });

  // Before the paint, so the table never shows with old places.
  useLayoutEffect(() => onChange(rows));
  return null;
});
