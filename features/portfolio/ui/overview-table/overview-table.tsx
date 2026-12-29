"use client";

import { useTranslations } from "next-intl";
import { Fragment, useCallback, useMemo } from "react";
import { Table, TableBody, TableCaption } from "@/components/ui/table";
import { AppRow } from "./app-row";
import { TableHeaderRow } from "./table-header-row";
import { useRowWindow } from "./use-row-window";
import type { ListFacts, OverviewView } from "./view";

/** The usual heights of a row in px, before it is measured. */
const ROW_HEIGHT = 53;
const FLAGGED_ROW_HEIGHT = 77;

export interface OverviewTableProps {
  view: OverviewView;
  facts: ListFacts;
}

/** The apps as a table, wide or compact. Every cell of both layouts is there, and the style sheet chooses. */
export function OverviewTable({ view, facts }: OverviewTableProps) {
  const { apps, sort, onSort, areDescriptionsFull } = view;
  const t = useTranslations("overview.caption");
  const { listRef, onFocus, rows, after, measure } = useRowWindow<HTMLTableSectionElement>({
    ids: useMemo(() => apps.map(({ id }) => id), [apps]),
    estimate: useCallback(
      (index: number) => (apps[index]?.attention.needsAttention ? FLAGGED_ROW_HEIGHT : ROW_HEIGHT),
      [apps],
    ),
  });

  return (
    <Table container={false} lines="two" aria-rowcount={apps.length + 1} className="table-fixed">
      <TableCaption className="sr-only">{t(sort, { count: apps.length })}</TableCaption>
      <TableHeaderRow sort={sort} onSort={onSort} />
      <TableBody ref={listRef} onFocus={onFocus}>
        {rows.map(({ index, id, before }) => {
          const app = apps[index];
          return (
            app && (
              <Fragment key={id}>
                <Spacer height={before} />
                <AppRow
                  ref={measure}
                  index={index}
                  app={app}
                  facts={facts}
                  isDescriptionFull={areDescriptionsFull}
                />
              </Fragment>
            )
          );
        })}
        <Spacer height={after} />
      </TableBody>
    </Table>
  );
}

/** Stands for rows that are not in the page. One cell, because more columns would take room. */
const Spacer = ({ height }: { height: number }) =>
  height > 0 && (
    <tr aria-hidden="true">
      <td className="p-0" style={{ height }} />
    </tr>
  );
