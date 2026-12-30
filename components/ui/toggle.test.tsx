import { screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";
import { expectNoAxeViolations } from "@/tests/helpers/axe";
import { focusOverrides, renderInTheme, THEMES } from "@/tests/helpers/theme";
import { Toggle } from "./toggle";

const VARIANTS = ["default", "outline"] as const;
const SIZES = ["sm", "default"] as const;

describe.each(THEMES)("Toggle in the %s theme", (theme) => {
  it("every variant and size renders", () => {
    renderInTheme(
      theme,
      <>
        {VARIANTS.flatMap((variant) =>
          SIZES.map((size) => (
            <Toggle key={`${variant} ${size}`} variant={variant} size={size}>
              {`${variant} ${size}`}
            </Toggle>
          )),
        )}
      </>,
    );

    const looks = screen.getAllByRole("button").map((button) => button.className);
    expect(new Set(looks).size).toBe(4);
  });

  it("keyboard follows the APG pattern", async () => {
    const user = userEvent.setup();
    const onPressedChange = vi.fn();
    renderInTheme(theme, <Toggle onPressedChange={onPressedChange}>Table</Toggle>);
    const toggle = screen.getByRole("button", { name: "Table", pressed: false });

    await user.tab();
    expect(toggle).toHaveFocus();
    await user.keyboard(" ");
    expect(toggle).toHaveAttribute("aria-pressed", "true");
    await user.keyboard("{Enter}");
    expect(toggle).toHaveAttribute("aria-pressed", "false");

    expect(onPressedChange.mock.calls).toEqual([[true], [false]]);
  });

  it("a disabled toggle cannot be changed", async () => {
    const user = userEvent.setup();
    const onPressedChange = vi.fn();
    renderInTheme(
      theme,
      <Toggle disabled onPressedChange={onPressedChange}>
        Table
      </Toggle>,
    );

    await user.click(screen.getByRole("button"));

    expect(onPressedChange).not.toHaveBeenCalled();
    expect(screen.getByRole("button")).toBeDisabled();
  });

  it("shows that it is on with a bar and not by colour alone", () => {
    renderInTheme(theme, <Toggle defaultPressed>Table</Toggle>);

    expect(screen.getByRole("button")).toHaveClass("data-[state=on]:after:border-primary");
  });

  it("focus is visible and axe finds nothing", async () => {
    const { container } = renderInTheme(
      theme,
      <>
        <Toggle>Off</Toggle>
        <Toggle defaultPressed>On</Toggle>
        <Toggle disabled>Disabled</Toggle>
      </>,
    );

    expect(focusOverrides(container)).toEqual([]);
    await expectNoAxeViolations(container);
  });
});
