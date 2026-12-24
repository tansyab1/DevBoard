import { screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { CATALOGUE } from "@/i18n/catalogue";
import { IntlProvider } from "@/i18n/intl-provider";
import { expectNoAxeViolations } from "@/tests/helpers/axe";
import { renderInTheme, THEMES } from "@/tests/helpers/theme";
import { FirstTimeBadge } from "./first-time-badge";

describe.each(THEMES)("FirstTimeBadge in the %s theme", (theme) => {
  const renderBadge = () =>
    renderInTheme(
      theme,
      <IntlProvider messages={{ contributor: CATALOGUE.contributor }}>
        <FirstTimeBadge />
      </IntlProvider>,
    );

  it("each state has text and an icon", () => {
    renderBadge();

    const badge = screen.getByText("First-time contributor");
    expect(badge).toHaveClass("bg-info-subtle", "text-info-foreground");
    expect(badge.querySelector("svg")).toHaveClass("lucide-sparkles");
    expect(badge.querySelector("svg")).toHaveAttribute("aria-hidden", "true");
  });

  it("axe finds nothing", async () => {
    await expectNoAxeViolations(renderBadge().container);
  });
});
