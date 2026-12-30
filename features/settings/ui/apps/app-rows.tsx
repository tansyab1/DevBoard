import { type ReactNode, type RefObject, useEffect, useRef } from "react";
import { Skeleton } from "@/components/ui/skeleton";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { useIsMobile } from "@/hooks/use-mobile";

/** Marks a row for `useRowFocus`. Its first button takes the focus. */
const ROW = "data-row";

export interface AppRow {
  readonly key: string;
  readonly name: ReactNode;
  readonly detail: ReactNode;
  readonly actions: ReactNode;
}

export interface AppRowsProps {
  /** The id of the heading that names the list. */
  readonly labelledBy: string;
  readonly columns: {
    readonly app: string;
    /** Without it the detail stands under the name. */
    readonly detail?: string;
    readonly actions: string;
  };
  readonly rows: readonly AppRow[];
}

/** A table, and below 768 px a list of stacked rows whose buttons share the width (ux-spec.md S5). */
export function AppRows({ labelledBy, columns, rows }: AppRowsProps) {
  const isMobile = useIsMobile();
  if (isMobile) {
    return (
      <ul aria-labelledby={labelledBy} className="grid divide-y">
        {rows.map(({ key, name, detail, actions }) => (
          <li key={key} {...{ [ROW]: key }} className="grid gap-2 py-3">
            <div className="grid justify-items-start gap-1">
              <span className="font-medium wrap-anywhere">{name}</span>
              {detail}
            </div>
            <div className="flex flex-wrap gap-2 *:h-auto *:min-h-(--density-control-lg) *:flex-1 *:whitespace-normal">
              {actions}
            </div>
          </li>
        ))}
      </ul>
    );
  }

  const hasDetailColumn = columns.detail !== undefined;
  return (
    <Table aria-labelledby={labelledBy}>
      <TableHeader>
        <TableRow>
          <TableHead>{columns.app}</TableHead>
          {hasDetailColumn && <TableHead>{columns.detail}</TableHead>}
          <TableHead>{columns.actions}</TableHead>
        </TableRow>
      </TableHeader>
      <TableBody>
        {rows.map(({ key, name, detail, actions }) => (
          <TableRow key={key} {...{ [ROW]: key }}>
            <TableHead scope="row" className="w-full text-start wrap-anywhere">
              {name}
              {!hasDetailColumn && detail}
            </TableHead>
            {hasDetailColumn && <TableCell>{detail}</TableCell>}
            <TableCell>
              <div className="flex gap-2">{actions}</div>
            </TableCell>
          </TableRow>
        ))}
      </TableBody>
    </Table>
  );
}

const SKELETON_ROWS = 5;

export function AppRowsSkeleton() {
  return (
    <div className="grid gap-3">
      {Array.from({ length: SKELETON_ROWS }, (_, index) => (
        <Skeleton key={index} variant="row" />
      ))}
    </div>
  );
}

/**
 * `focusRow` moves the focus to the first button of a row. A row that is in `keys`, but not on the page yet, gets it when it
 * comes. Without such a row, the heading gets it.
 */
export function useRowFocus(keys: readonly string[], heading: RefObject<HTMLElement | null>) {
  const region = useRef<HTMLDivElement>(null);
  const wish = useRef<{ readonly key: string | undefined }>(undefined);

  const rowOf = (key: string) => region.current?.querySelector(`[${ROW}="${key}"]`);
  const fulfil = () => {
    if (!wish.current) return;
    const { key } = wish.current;
    const button = key === undefined ? null : rowOf(key)?.querySelector("button");
    if (!button && key !== undefined && keys.includes(key)) return;
    wish.current = undefined;
    (button ?? heading.current)?.focus();
  };
  useEffect(fulfil);

  const focusRow = (key: string | undefined) => {
    wish.current = { key };
    fulfil();
  };
  /** Before a row goes: the next one gets the focus, or the one before the last row. */
  const leaveRow = (key: string) => {
    const focused = document.activeElement;
    // The owner is somewhere else by now. Safari does not focus a button that is pressed.
    if (focused !== document.body && !rowOf(key)?.contains(focused)) return;
    const place = keys.indexOf(key);
    focusRow(keys[place + 1] ?? keys[place - 1]);
  };
  return { region, focusRow, leaveRow };
}
