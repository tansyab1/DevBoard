import { screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { expectNoAxeViolations } from "@/tests/helpers/axe";
import { focusOverrides, renderInTheme, THEMES } from "@/tests/helpers/theme";
import { Progress } from "./progress";

const bar = () => screen.getByRole("progressbar");
const fill = () => bar().querySelector<HTMLElement>("[data-slot=progress-indicator]");
const marker = () => bar().querySelector("[data-slot=progress-cap]");

describe.each(THEMES)("Progress in the %s theme", (theme) => {
  it("every variant and size renders", () => {
    renderInTheme(
      theme,
      <>
        {(["default", "budget", "milestone"] as const).flatMap((variant) => [
          <Progress
            key={`${variant}-sm`}
            aria-label={`${variant} sm`}
            variant={variant}
            size="sm"
            value={10}
          />,
          <Progress key={variant} aria-label={`${variant} default`} variant={variant} value={10} />,
        ])}
      </>,
    );

    for (const variant of ["default", "budget", "milestone"]) {
      expect(screen.getByRole("progressbar", { name: `${variant} sm` })).toHaveClass("h-1");
      expect(screen.getByRole("progressbar", { name: `${variant} default` })).toHaveClass("h-2");
    }
  });

  it("a known value has a name, a number and a readable text", () => {
    renderInTheme(
      theme,
      <Progress aria-label="Import" value={37} max={200} aria-valuetext="37 of 200 repositories" />,
    );

    expect(bar()).toHaveAccessibleName("Import");
    expect(bar()).toHaveAttribute("aria-valuemin", "0");
    expect(bar()).toHaveAttribute("aria-valuenow", "37");
    expect(bar()).toHaveAttribute("aria-valuemax", "200");
    expect(bar()).toHaveAttribute("aria-valuetext", "37 of 200 repositories");
    expect(fill()).toHaveStyle({ transform: "translateX(-81.5%)" });
  });

  it("the value reads as a percentage without a text", () => {
    renderInTheme(theme, <Progress aria-label="Import" value={1} max={4} />);

    expect(bar()).toHaveAttribute("aria-valuetext", "25%");
  });

  it("the 50% marker shows", () => {
    renderInTheme(theme, <Progress aria-label="Budget" variant="budget" value={25} />);

    expect(marker()).toHaveClass("left-1/2");
    // The visible sentence next to the bar names the cap.
    expect(marker()).toHaveAttribute("aria-hidden", "true");
  });

  it.each(["default", "milestone"] as const)("%s has no marker", (variant) => {
    renderInTheme(theme, <Progress aria-label="Import" variant={variant} value={25} />);

    expect(marker()).toBeNull();
  });

  it("complete state", () => {
    renderInTheme(theme, <Progress aria-label="v2" variant="milestone" value={4} max={4} />);

    expect(bar()).toHaveAttribute("data-state", "complete");
    expect(fill()).toHaveStyle({ transform: "translateX(0%)" });
    expect(fill()).toHaveClass("data-[state=complete]:border-success");
  });

  it.each([
    ["no value", undefined, undefined],
    ["null", null, 100],
    ["not a number", Number.NaN, 100],
    ["nothing to count", 0, 0],
  ])("%s is unknown progress, not 0%", (_case, value, max) => {
    const logged = vi.spyOn(console, "error").mockImplementation(() => {});
    renderInTheme(theme, <Progress aria-label="Import" value={value} max={max} />);

    expect(bar()).toHaveAttribute("data-state", "indeterminate");
    expect(bar()).not.toHaveAttribute("aria-valuenow");
    expect(bar()).not.toHaveAttribute("aria-valuetext");
    // The pulse stops under reduced motion (globals.css); the centred part still differs from a value.
    expect(fill()).toHaveClass("animate-pulse", "mx-auto", "w-1/3");
    expect(fill()?.style.transform).toBe("");
    expect(logged).not.toHaveBeenCalled();
  });

  it.each([
    ["above the maximum", 130, "100"],
    ["below zero", -5, "0"],
  ])("a value %s stays inside the bar", (_case, value, now) => {
    renderInTheme(theme, <Progress aria-label="Budget" value={value} />);

    expect(bar()).toHaveAttribute("aria-valuenow", now);
  });

  it("a step is not announced", () => {
    const { container, rerender } = renderInTheme(
      theme,
      <Progress aria-label="Import" value={1} />,
    );
    rerender(<Progress aria-label="Import" value={2} />);

    expect(container.querySelector("[aria-live], [role=status], [role=alert]")).toBeNull();
  });

  it("axe finds nothing and no class changes the focus style", async () => {
    const { container } = renderInTheme(
      theme,
      <>
        <h2 id="budget">Rate-limit budget</h2>
        <Progress aria-labelledby="budget" variant="budget" value={25} />
        <Progress aria-label="Import" />
      </>,
    );

    await expectNoAxeViolations(container);
    expect(focusOverrides(container)).toEqual([]);
  });
});
