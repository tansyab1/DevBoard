"use client";

import { lazy, Suspense, useRef, useState } from "react";
import { likelyHeightOf, type OverviewTableProps, TableOfRows } from "./table-of-rows";
import { useScrollAnchor } from "./use-scroll-anchor";
import { MOST_ROWS_WITHOUT_WINDOW } from "./view";

/** Enough for the first view of a large screen. */
const FIRST_ROWS = 30;

/** Every row is in the page. */
function ShortTable({ view, facts }: OverviewTableProps) {
  const listRef = useRef<HTMLTableSectionElement>(null);
  useScrollAnchor(listRef);
  return <TableOfRows view={view} facts={facts} rows={rowsOf(view.apps)} listRef={listRef} />;
}

/** Stands for a long table until its part is there. It has the height of all rows, so nothing jumps. */
const StartOfLongTable = ({ view, facts }: OverviewTableProps) => (
  <TableOfRows
    view={view}
    facts={facts}
    rows={rowsOf(view.apps.slice(0, FIRST_ROWS))}
    after={view.apps.slice(FIRST_ROWS).reduce((sum, app) => sum + likelyHeightOf(app), 0)}
  />
);

const rowsOf = (apps: OverviewTableProps["view"]["apps"]) =>
  apps.map((_app, index) => ({ index, before: 0 }));

/** About 14 kB that short lists never need. If it does not load, a long list is slower and shows the same. */
const LongTable = lazy(() => import("./long-table").catch(() => ({ default: ShortTable })));

/**
 * The apps as a table. The choice stays while the table is there: another component would replace every
 * row, and the focus, an open breakdown and the measured heights would go with them.
 */
export function OverviewTable(props: OverviewTableProps) {
  const [isLong] = useState(props.facts.appCount > MOST_ROWS_WITHOUT_WINDOW);
  if (!isLong) return <ShortTable {...props} />;
  return (
    <Suspense fallback={<StartOfLongTable {...props} />}>
      <LongTable {...props} />
    </Suspense>
  );
}
