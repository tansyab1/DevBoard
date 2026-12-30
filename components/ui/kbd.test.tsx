import { render, screen } from "@testing-library/react";
import { beforeEach, describe, expect, it } from "vitest";
import { expectNoAxeViolations } from "@/tests/helpers/axe";
import { Kbd, KbdGroup } from "./kbd";

describe.each(["light", "dark"])("Kbd in the %s theme", (theme) => {
  beforeEach(() => {
    document.documentElement.className = theme;
  });

  it("every variant renders", () => {
    render(
      <KbdGroup data-testid="group">
        <Kbd>g</Kbd>
        <Kbd>o</Kbd>
      </KbdGroup>,
    );

    for (const key of ["g", "o"]) expect(screen.getByText(key).tagName).toBe("KBD");
    expect(screen.getByTestId("group").tagName).toBe("KBD");
    expect(screen.getByTestId("group")).toHaveTextContent("go");
  });

  it("axe finds nothing", async () => {
    const { container } = render(
      <p>
        <Kbd>⌘K</Kbd>
      </p>,
    );

    await expectNoAxeViolations(container);
  });
});

describe("Kbd", () => {
  it("uses the mono hint style of the design system", () => {
    render(<Kbd>/</Kbd>);

    expect(screen.getByText("/")).toHaveClass(
      "font-mono",
      "text-2xs",
      "rounded-sm",
      "bg-muted",
      "border",
    );
  });

  it("is not a control", () => {
    render(<Kbd>/</Kbd>);

    expect(screen.getByText("/")).not.toHaveAttribute("tabindex");
    expect(screen.queryByRole("button")).not.toBeInTheDocument();
  });

  it("lets a class of the caller win", () => {
    render(<Kbd className="bg-card">/</Kbd>);

    expect(screen.getByText("/")).toHaveClass("bg-card");
    expect(screen.getByText("/")).not.toHaveClass("bg-muted");
  });
});
