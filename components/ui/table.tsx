import { cva, type VariantProps } from "class-variance-authority";
import type { ComponentProps } from "react";
import { cn } from "@/lib/utils";

/** Minimum row heights; a row grows with its content. */
const tableVariants = cva("w-full caption-bottom text-sm", {
  variants: {
    density: { compact: "", comfortable: "" },
    /** `two` is for the rows of the Overview. */
    lines: { single: "", two: "" },
  },
  compoundVariants: [
    {
      density: "compact",
      lines: "single",
      class: "[--row-height:var(--table-row-height-compact)]",
    },
    {
      density: "comfortable",
      lines: "single",
      class: "[--row-height:var(--table-row-height-comfortable)]",
    },
    {
      density: "compact",
      lines: "two",
      class: "[--row-height:var(--table-row-height-two-line-compact)]",
    },
    {
      density: "comfortable",
      lines: "two",
      class: "[--row-height:var(--table-row-height-two-line-comfortable)]",
    },
  ],
  defaultVariants: { density: "compact", lines: "single" },
});

/**
 * `container={false}` leaves out the scrolling wrapper. A sticky header needs that, because it
 * would stick to the wrapper and not to the page (architecture §8).
 */
function Table({
  className,
  container = true,
  density,
  lines,
  ...props
}: ComponentProps<"table"> & VariantProps<typeof tableVariants> & { container?: boolean }) {
  const table = (
    <table
      data-slot="table"
      className={cn(tableVariants({ density, lines }), className)}
      {...props}
    />
  );
  if (!container) return table;
  return (
    <div data-slot="table-container" className="relative w-full overflow-x-auto">
      {table}
    </div>
  );
}

/** `sticky` holds the header under the top bar. Only for a table with `container={false}`. */
function TableHeader({
  className,
  sticky = false,
  ...props
}: ComponentProps<"thead"> & { sticky?: boolean }) {
  return (
    <thead
      data-slot="table-header"
      className={cn(
        sticky && "sticky top-(--shell-top-bar-height) z-(--z-sticky) bg-background",
        className,
      )}
      {...props}
    />
  );
}

function TableBody({ className, ...props }: ComponentProps<"tbody">) {
  return <tbody data-slot="table-body" className={className} {...props} />;
}

function TableFooter({ className, ...props }: ComponentProps<"tfoot">) {
  return (
    <tfoot
      data-slot="table-footer"
      className={cn("border-t bg-muted font-medium", className)}
      {...props}
    />
  );
}

/** `flagged` draws the warning bar. Its reason must also be there as text. */
function TableRow({
  className,
  flagged = false,
  ...props
}: ComponentProps<"tr"> & { flagged?: boolean }) {
  return (
    <tr
      data-slot="table-row"
      className={cn(
        "transition-colors duration-(--motion-duration-instant) in-[tbody]:h-(--row-height) in-[tbody]:border-b in-[tbody]:last:border-b-0 in-[tbody]:hover:bg-table-row-hover",
        // Inside the row, so that a scrolling wrapper cannot cut it off.
        "in-[tbody]:has-focus-visible:rounded-md in-[tbody]:has-focus-visible:outline-2 in-[tbody]:has-focus-visible:-outline-offset-2 in-[tbody]:has-focus-visible:outline-ring",
        flagged &&
          "*:first:relative *:first:before:absolute *:first:before:inset-y-0 *:first:before:start-0 *:first:before:w-(--border-width-indicator) *:first:before:bg-table-row-attention-indicator",
        className,
      )}
      {...props}
    />
  );
}

const CELL = "px-2 py-1 text-start align-middle";

/** Header of a column, or with `scope="row"` of a row, which then looks like a cell. */
function TableHead({ className, scope = "col", ...props }: ComponentProps<"th">) {
  const isRowHeader = scope === "row" || scope === "rowgroup";
  return (
    <th
      data-slot="table-head"
      scope={scope}
      className={cn(
        CELL,
        "font-medium",
        // A shadow and not a border: collapsed borders do not move with a sticky header.
        !isRowHeader &&
          "h-(--table-header-height) py-0 whitespace-nowrap text-muted-foreground shadow-[inset_0_-1px_0_var(--border)]",
        className,
      )}
      {...props}
    />
  );
}

function TableCell({ className, ...props }: ComponentProps<"td">) {
  return <td data-slot="table-cell" className={cn(CELL, className)} {...props} />;
}

function TableCaption({ className, ...props }: ComponentProps<"caption">) {
  return (
    <caption
      data-slot="table-caption"
      className={cn("mt-4 text-sm text-muted-foreground", className)}
      {...props}
    />
  );
}

export { Table, TableBody, TableCaption, TableCell, TableFooter, TableHead, TableHeader, TableRow };
