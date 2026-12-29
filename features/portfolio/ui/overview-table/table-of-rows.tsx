import { useTranslations } from "next-intl";
import { type FocusEvent, Fragment, type MouseEvent, type Ref } from "react";
import { Table, TableBody, TableCaption } from "@/components/ui/table";
import { AppRow } from "./app-row";
import { TableHeaderRow } from "./table-header-row";
import type { ListFacts, OverviewApp, OverviewView } from "./view";

/** The usual heights of a row in px, before it is measured. */
const ROW_HEIGHT = 53;
const FLAGGED_ROW_HEIGHT = 77;

export const likelyHeightOf = (app: OverviewApp | undefined): number =>
  app?.attention.needsAttention ? FLAGGED_ROW_HEIGHT : ROW_HEIGHT;

export interface OverviewTableProps {
  view: OverviewView;
  facts: ListFacts;
}

export interface TableOfRowsProps extends OverviewTableProps {
  /** The rows that are in the page: which app, and the height in px that is left out before it. */
  rows: readonly { readonly index: number; readonly before: number }[];
  /** The height in px of the rows that are left out at the end. */
  after: number;
  /** All rows, the ones near the window, or the first ones of a long list. */
  holds: "all" | "window" | "start";
  listRef: Ref<HTMLTableSectionElement>;
  rowRef: Ref<HTMLTableRowElement> | undefined;
  /** The reader uses a row, or a part of it. */
  onKeep: ((event: FocusEvent | MouseEvent) => void) | undefined;
}

/** Wide and compact in one: every cell of both layouts is there, and the style sheet chooses. */
export function TableOfRows({
  view: { apps, sort, onSort, areDescriptionsFull },
  facts,
  rows,
  after,
  holds,
  listRef,
  rowRef,
  onKeep,
}: TableOfRowsProps) {
  const t = useTranslations("overview.caption");
  return (
    <Table container={false} lines="two" aria-rowcount={apps.length + 1} className="table-fixed">
      <TableCaption className="sr-only">{t(sort, { count: apps.length })}</TableCaption>
      <TableHeaderRow sort={sort} onSort={onSort} />
      <TableBody ref={listRef} data-rows={holds} onFocus={onKeep} onClick={onKeep}>
        {rows.map(({ index, before }) => {
          const app = apps[index];
          return (
            app && (
              <Fragment key={app.id}>
                <Spacer height={before} />
                <AppRow
                  ref={rowRef}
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
