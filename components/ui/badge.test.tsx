import { screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { HammerIcon } from "lucide-react";
import { describe, expect, it } from "vitest";
import { expectNoAxeViolations } from "@/tests/helpers/axe";
import { focusOverrides, renderInTheme, THEMES } from "@/tests/helpers/theme";
import { Badge } from "./badge";

const VARIANTS = [
  "default",
  "secondary",
  "outline",
  "destructive",
  "success",
  "warning",
  "info",
  "status-idea",
  "status-building",
  "status-released",
  "status-maintained",
  "status-archived",
] as const;

const allVariants = VARIANTS.map((variant) => (
  <Badge key={variant} variant={variant}>
    <HammerIcon />
    {variant}
  </Badge>
));

// A badge has one size and is not a control, so it has no disabled or loading state.
describe.each(THEMES)("Badge in the %s theme", (theme) => {
  it("every variant and size renders", () => {
    renderInTheme(theme, <>{allVariants}</>);

    const badges = VARIANTS.map((variant) => screen.getByText(variant));
    expect(new Set(badges.map((badge) => badge.className)).size).toBe(VARIANTS.length);
    for (const badge of badges) {
      expect(badge).toHaveClass("h-5", "text-xs");
      expect(badge.querySelector("svg")).toHaveAttribute("aria-hidden", "true");
    }
  });

  it("focus is visible when it is a link", async () => {
    const user = userEvent.setup();
    const { container } = renderInTheme(
      theme,
      <Badge asChild>
        <a href="/inbox">14 items</a>
      </Badge>,
    );

    await user.tab();

    expect(screen.getByRole("link", { name: "14 items" })).toHaveFocus();
    expect(focusOverrides(container)).toEqual([]);
  });

  it("axe finds nothing", async () => {
    const { container } = renderInTheme(
      theme,
      <>
        {allVariants}
        <Badge asChild>
          <a href="/inbox">14 items</a>
        </Badge>
      </>,
    );

    await expectNoAxeViolations(container);
  });
});

it("a badge is no focus stop by default", async () => {
  const user = userEvent.setup();
  renderInTheme("light", <Badge>14</Badge>);

  await user.tab();

  expect(document.body).toHaveFocus();
});
