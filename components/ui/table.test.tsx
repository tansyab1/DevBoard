import { render, screen, within } from "@testing-library/react";
import type { ComponentProps } from "react";
import { beforeEach, describe, expect, it } from "vitest";
import { expectNoAxeViolations } from "@/tests/helpers/axe";
import { Skeleton } from "./skeleton";
import {
  Table,
  TableBody,
  TableCaption,
  TableCell,
  TableFooter,
  TableHead,
  TableHeader,
  TableRow,
} from "./table";

function Apps({
  sticky,
  rows,
  ...props
}: ComponentProps<typeof Table> & { sticky?: boolean; rows?: React.ReactNode }) {
  return (
    <Table {...props}>
      <TableCaption>Apps</TableCaption>
      <TableHeader sticky={sticky}>
        <TableRow>
          <TableHead aria-sort="ascending">
            <button type="button">App</button>
          </TableHead>
          <TableHead>Open issues</TableHead>
        </TableRow>
      </TableHeader>
      <TableBody>
        {rows ?? (
          <TableRow>
            <TableHead scope="row">
              <a href="https://devboard.example/apps/octo-owner/alpha">alpha</a>
            </TableHead>
            <TableCell>3</TableCell>
          </TableRow>
        )}
      </TableBody>
      <TableFooter>
        <TableRow>
          <TableHead scope="row">Total</TableHead>
          <TableCell>3</TableCell>
        </TableRow>
      </TableFooter>
    </Table>
  );
}

/** Elements between the table and the test container, which could stop a sticky header. */
function wrappersOf(table: HTMLElement, container: HTMLElement): Element[] {
  const wrappers: Element[] = [];
  for (let node = table.parentElement; node && node !== container; node = node.parentElement) {
    wrappers.push(node);
  }
  return wrappers;
}

describe.each(["light", "dark"])("Table in the %s theme", (theme) => {
  beforeEach(() => {
    document.documentElement.className = theme;
  });

  it.each([
    ["compact", "single", "var(--table-row-height-compact)"],
    ["comfortable", "single", "var(--table-row-height-comfortable)"],
    ["compact", "two", "var(--table-row-height-two-line-compact)"],
    ["comfortable", "two", "var(--table-row-height-two-line-comfortable)"],
  ] as const)("every variant renders: %s, %s line", (density, lines, height) => {
    render(<Apps density={density} lines={lines} />);

    expect(screen.getByRole("table", { name: "Apps" })).toHaveClass(`[--row-height:${height}]`);
    expect(screen.getAllByRole("row")[1]).toHaveClass("in-[tbody]:h-(--row-height)");
  });

  it.each([
    ["default", <Apps key="t" />],
    ["sticky header", <Apps key="t" container={false} sticky />],
    [
      "flagged",
      <Apps
        key="t"
        rows={
          <TableRow flagged>
            <TableHead scope="row">alpha</TableHead>
            <TableCell>Needs attention</TableCell>
          </TableRow>
        }
      />,
    ],
    [
      "loading",
      <Apps
        key="t"
        aria-busy="true"
        rows={
          <TableRow>
            <TableCell colSpan={2}>
              <Skeleton />
            </TableCell>
          </TableRow>
        }
      />,
    ],
    [
      "empty or error",
      <Apps
        key="t"
        rows={
          <TableRow>
            <TableCell colSpan={2}>No apps to show</TableCell>
          </TableRow>
        }
      />,
    ],
  ])("axe finds nothing: %s", async (_, table) => {
    const { container } = render(table);

    await expectNoAxeViolations(container);
  });
});

describe("Table container", () => {
  it("container=false renders no overflow wrapper", () => {
    const { container } = render(<Apps container={false} />);

    expect(wrappersOf(screen.getByRole("table"), container)).toEqual([]);
    expect(container.querySelector("[class*=overflow]")).toBeNull();
  });

  it("scrolls a wide table inside a wrapper by default", () => {
    const { container } = render(<Apps />);

    const [wrapper, ...others] = wrappersOf(screen.getByRole("table"), container);
    expect(wrapper).toHaveClass("overflow-x-auto");
    expect(others).toEqual([]);
  });
});

describe("Table header", () => {
  it("the header sticks", () => {
    render(<Apps container={false} sticky />);

    const [header] = screen.getAllByRole("rowgroup");
    expect(header).toHaveClass(
      "sticky",
      "top-[calc(var(--shell-top-bar-height)+var(--border-width-hairline))]",
      "z-(--z-sticky)",
      "bg-background",
    );
  });

  it("does not stick unless asked", () => {
    render(<Apps />);

    expect(screen.getAllByRole("rowgroup")[0]).not.toHaveClass("sticky");
  });

  it("is one line of the height that the scroll padding is computed from", () => {
    render(<Apps />);

    expect(screen.getByRole("columnheader", { name: "App" })).toHaveClass(
      "h-(--table-header-height)",
      "whitespace-nowrap",
    );
  });

  it("header cells name their column, or their row when told", () => {
    render(<Apps />);

    for (const cell of screen.getAllByRole("columnheader"))
      expect(cell).toHaveAttribute("scope", "col");
    expect(screen.getByRole("rowheader", { name: "alpha" })).toHaveAttribute("scope", "row");
  });

  it("a row header grows with its text", () => {
    render(<Apps />);

    const cell = screen.getByRole("rowheader", { name: "alpha" });
    expect(cell).not.toHaveClass("whitespace-nowrap");
    expect(cell).not.toHaveClass("h-(--table-header-height)");
  });

  it("passes the sort order on", () => {
    render(<Apps />);

    const header = screen.getByRole("columnheader", { name: "App" });
    expect(header).toHaveAttribute("aria-sort", "ascending");
    expect(within(header).getByRole("button")).toBeInTheDocument();
  });
});

describe("Table lines", () => {
  // Collapsed borders make a row lower beside a spacer row (docs/spikes/overview-table.md).
  it("belong to the cells, because the borders do not collapse", () => {
    render(<Apps />);

    expect(screen.getByRole("table")).toHaveClass("border-separate", "border-spacing-0");
    expect(screen.getAllByRole("row")[1]).toHaveClass("in-[tbody]:not-last:*:border-b");
    const [, , footer] = screen.getAllByRole("rowgroup");
    expect(footer).toHaveClass("[&>tr:first-child>*]:border-t");
  });
});

describe("Table row", () => {
  it("shows hover in the body only, and the focus of what it holds", () => {
    render(<Apps />);

    expect(screen.getAllByRole("row")[1]).toHaveClass(
      "in-[tbody]:hover:bg-table-row-hover",
      "in-[tbody]:has-focus-visible:outline-ring",
    );
  });

  it("only a flagged row has the warning bar", () => {
    const bar = "*:first:before:bg-table-row-attention-indicator";
    render(
      <Table>
        <TableBody>
          <TableRow flagged>
            <TableCell>flagged</TableCell>
          </TableRow>
          <TableRow>
            <TableCell>other</TableCell>
          </TableRow>
        </TableBody>
      </Table>,
    );

    const [flagged, other] = screen.getAllByRole("row");
    expect(flagged).toHaveClass(bar);
    expect(other).not.toHaveClass(bar);
  });

  it("cells wrap instead of making the table wider", () => {
    render(<Apps />);

    expect(screen.getAllByRole("cell")[0]).not.toHaveClass("whitespace-nowrap");
  });
});
