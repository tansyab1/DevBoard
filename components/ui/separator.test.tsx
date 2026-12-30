import { render, screen } from "@testing-library/react";
import { beforeEach, describe, expect, it } from "vitest";
import { expectNoAxeViolations } from "@/tests/helpers/axe";
import { Separator } from "./separator";

const ORIENTATIONS = ["horizontal", "vertical"] as const;

describe.each(["light", "dark"])("Separator in the %s theme", (theme) => {
  beforeEach(() => {
    document.documentElement.className = theme;
  });

  it.each(ORIENTATIONS)("every variant renders: %s", (orientation) => {
    render(<Separator orientation={orientation} data-testid="line" />);

    expect(screen.getByTestId("line")).toHaveAttribute("data-orientation", orientation);
    expect(screen.getByTestId("line")).toHaveClass("bg-border");
  });

  it.each(ORIENTATIONS)("axe finds nothing: %s", async (orientation) => {
    const { container } = render(
      <div>
        <Separator orientation={orientation} />
        <Separator orientation={orientation} decorative={false} />
      </div>,
    );

    await expectNoAxeViolations(container);
  });
});

describe("Separator", () => {
  it("is horizontal and decorative by default", () => {
    render(<Separator data-testid="line" />);

    expect(screen.getByTestId("line")).toHaveAttribute("data-orientation", "horizontal");
    expect(screen.getByTestId("line")).toHaveAttribute("role", "none");
    expect(screen.queryByRole("separator")).not.toBeInTheDocument();
  });

  it("tells its orientation when it separates content", () => {
    render(<Separator orientation="vertical" decorative={false} />);

    expect(screen.getByRole("separator")).toHaveAttribute("aria-orientation", "vertical");
  });

  it("a vertical line fills a row whose height comes from its content", () => {
    render(<Separator orientation="vertical" data-testid="line" />);

    // `h-full` is a share of an unknown height there, and gives a line of 0 px.
    expect(screen.getByTestId("line")).toHaveClass("data-[orientation=vertical]:self-stretch");
    expect(screen.getByTestId("line")).not.toHaveClass("data-[orientation=vertical]:h-full");
  });
});
