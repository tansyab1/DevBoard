import { render, screen } from "@testing-library/react";
import { beforeEach, describe, expect, it } from "vitest";
import { expectNoAxeViolations } from "@/tests/helpers/axe";
import { Skeleton } from "./skeleton";

const VARIANTS = ["line", "block", "row", "chart"] as const;

describe.each(["light", "dark"])("Skeleton in the %s theme", (theme) => {
  beforeEach(() => {
    document.documentElement.className = theme;
  });

  it.each(VARIANTS)("every variant renders: %s", (variant) => {
    render(<Skeleton variant={variant} data-testid="skeleton" />);

    expect(screen.getByTestId("skeleton")).toHaveAttribute("data-variant", variant);
    expect(screen.getByTestId("skeleton")).toHaveClass("bg-muted", "animate-pulse");
  });

  it("axe finds nothing", async () => {
    const { container } = render(
      <section aria-busy="true" aria-label="Apps">
        {VARIANTS.map((variant) => (
          <Skeleton key={variant} variant={variant} />
        ))}
      </section>,
    );

    await expectNoAxeViolations(container);
  });
});

describe("Skeleton", () => {
  it("is hidden from assistive technology, also when the caller says otherwise", () => {
    render(<Skeleton aria-hidden={false} data-testid="skeleton" />);

    expect(screen.getByTestId("skeleton")).toHaveAttribute("aria-hidden", "true");
  });

  it("each variant has a height of its own, except the block", () => {
    const heights = VARIANTS.map((variant) => {
      const { container } = render(<Skeleton variant={variant} />);
      return [...(container.firstElementChild?.classList ?? [])].filter((name) =>
        /^(?:md:)?h-/.test(name),
      );
    });

    expect(heights).toEqual([["h-4"], [], ["h-(--table-row-height-compact)"], ["h-50", "md:h-60"]]);
  });

  it("takes the size of its target from the caller", () => {
    render(<Skeleton className="h-6 w-12" data-testid="skeleton" />);

    expect(screen.getByTestId("skeleton")).toHaveClass("h-6", "w-12");
    expect(screen.getByTestId("skeleton")).not.toHaveClass("h-4");
    expect(screen.getByTestId("skeleton")).not.toHaveClass("w-full");
  });

  it("may stand inside a line of text", () => {
    render(
      <p>
        <Skeleton data-testid="skeleton" />
      </p>,
    );

    // A block element inside <p> is invalid HTML and breaks hydration.
    expect(screen.getByTestId("skeleton").tagName).toBe("SPAN");
  });
});
