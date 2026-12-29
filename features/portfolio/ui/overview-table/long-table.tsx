"use client";

import { useCallback, useMemo } from "react";
import { likelyHeightOf, type OverviewTableProps, TableOfRows } from "./table-of-rows";
import { useRowWindow } from "./use-row-window";

/** Holds only the rows near the window. Its library is why it loads on demand (`overview-table.tsx`). */
export default function LongTable({ view, facts }: OverviewTableProps) {
  const { apps } = view;
  const { listRef, onFocus, rows, after, measure } = useRowWindow<HTMLTableSectionElement>({
    ids: useMemo(() => apps.map(({ id }) => id), [apps]),
    estimate: useCallback((index: number) => likelyHeightOf(apps[index]), [apps]),
  });

  return (
    <div data-slot="long-table">
      <TableOfRows
        view={view}
        facts={facts}
        rows={rows}
        after={after}
        listRef={listRef}
        rowRef={measure}
        onFocus={onFocus}
      />
    </div>
  );
}
