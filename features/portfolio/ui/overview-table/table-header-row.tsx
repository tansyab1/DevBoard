import { ArrowDownIcon, ArrowUpDownIcon, ArrowUpIcon } from "lucide-react";
import { useTranslations } from "next-intl";
import { Button } from "@/components/ui/button";
import { TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { cn } from "@/lib/utils";
import type { OverviewSort, OverviewView } from "./view";

interface Column {
  readonly key:
    | "app"
    | "status"
    | "attention"
    | "latestRelease"
    | "prsAndIssues"
    | "openIssues"
    | "prsToReview"
    | "lastCommit"
    | "actions";
  readonly sort?: OverviewSort;
  /** Only in this layout of the table. */
  readonly layout?: "wide" | "compact";
  readonly isAtEnd?: boolean;
}

/** One header row for both layouts. `overview-table.css` hides columns and sets their widths. */
const COLUMNS: readonly Column[] = [
  { key: "app", sort: "name" },
  { key: "status" },
  { key: "attention", sort: "attention", layout: "wide" },
  { key: "latestRelease", sort: "release" },
  { key: "prsAndIssues", layout: "compact" },
  { key: "openIssues", layout: "wide", isAtEnd: true },
  { key: "prsToReview", layout: "wide", isAtEnd: true },
  { key: "lastCommit", sort: "activity" },
  { key: "actions", isAtEnd: true },
];

/** Every sort has one direction: names from A to Z, all else with the highest or newest first. */
const DIRECTION = {
  attention: "descending",
  name: "ascending",
  activity: "descending",
  release: "descending",
} as const satisfies Record<OverviewSort, string>;

export function TableHeaderRow({ sort, onSort }: Partial<Pick<OverviewView, "sort" | "onSort">>) {
  const t = useTranslations("overview.columns");

  return (
    <TableHeader sticky>
      <TableRow aria-rowindex={1}>
        {COLUMNS.map(({ key, layout, isAtEnd, sort: ownSort }) => {
          const isSorted = ownSort !== undefined && ownSort === sort;
          return (
            <TableHead
              key={key}
              data-column={key}
              data-layout={layout}
              aria-sort={isSorted ? DIRECTION[ownSort] : undefined}
              // The size that the widths of ux-spec.md S2 were measured with.
              className={cn("text-xs", isAtEnd && "text-end")}
            >
              {ownSort && onSort ? (
                <SortableLabel sort={ownSort} isSorted={isSorted} onSort={onSort}>
                  {t(key)}
                </SortableLabel>
              ) : (
                // The compact column of the actions has no room for its name.
                <span>{t(key)}</span>
              )}
            </TableHead>
          );
        })}
      </TableRow>
    </TableHeader>
  );
}

function SortableLabel({
  sort,
  isSorted,
  onSort,
  children,
}: {
  sort: OverviewSort;
  isSorted: boolean;
  onSort: (sort: OverviewSort) => void;
  children: string;
}) {
  const SortedIcon = DIRECTION[sort] === "ascending" ? ArrowUpIcon : ArrowDownIcon;
  const Icon = isSorted ? SortedIcon : ArrowUpDownIcon;

  return (
    <>
      <span data-layout="wide">
        <Button variant="ghost" size="xs" className="-mx-2 px-2" onClick={() => onSort(sort)}>
          {children}
          <Icon aria-hidden="true" />
        </Button>
      </span>
      {/* Below that width the toolbar offers every sort. */}
      <span data-layout="compact">{children}</span>
    </>
  );
}
