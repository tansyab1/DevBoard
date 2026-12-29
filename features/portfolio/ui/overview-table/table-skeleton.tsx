import { Skeleton } from "@/components/ui/skeleton";
import { Table, TableBody, TableCell, TableRow } from "@/components/ui/table";
import { TableHeaderRow } from "./table-header-row";

const ROWS = Array.from({ length: 10 }, (_, index) => index);

/** The header row and ten rows of the usual height, while the apps load. */
export function TableSkeleton() {
  return (
    <Table container={false} lines="two" className="table-fixed">
      <TableHeaderRow />
      <TableBody>
        {ROWS.map((row) => (
          <TableRow key={row}>
            <TableCell>
              <span className="flex flex-col gap-2">
                <Skeleton className="w-1/3" />
                <Skeleton className="w-2/3" />
              </span>
            </TableCell>
            <SkeletonCell />
            <SkeletonCell layout="wide" />
            <SkeletonCell />
            <SkeletonCell layout="compact" />
            <SkeletonCell layout="wide" />
            <SkeletonCell layout="wide" />
            <SkeletonCell />
            <SkeletonCell />
          </TableRow>
        ))}
      </TableBody>
    </Table>
  );
}

const SkeletonCell = ({ layout }: { layout?: "wide" | "compact" }) => (
  <TableCell data-layout={layout}>
    <Skeleton />
  </TableCell>
);
