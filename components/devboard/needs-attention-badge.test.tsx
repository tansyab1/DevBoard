import { screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { CATALOGUE } from "@/i18n/catalogue";
import { IntlProvider } from "@/i18n/intl-provider";
import { expectNoAxeViolations } from "@/tests/helpers/axe";
import { renderInTheme, THEMES } from "@/tests/helpers/theme";
import { NeedsAttentionBadge } from "./needs-attention-badge";

const REASON = "PR #42 has waited 10 days";

const page = (showReason?: boolean) => (
  <IntlProvider messages={{ attention: CATALOGUE.attention }}>
    <table>
      <tbody>
        <tr>
          <td>
            <NeedsAttentionBadge reason={REASON} showReason={showReason} />
          </td>
        </tr>
      </tbody>
    </table>
  </IntlProvider>
);

describe.each(THEMES)("NeedsAttentionBadge in the %s theme", (theme) => {
  it("each state has text and an icon", () => {
    const { container } = renderInTheme(theme, page());

    const badge = screen.getByText("Needs attention");
    expect(badge).toHaveClass("bg-warning-subtle", "text-warning-foreground");
    expect(container.querySelectorAll("svg")).toHaveLength(1);
    expect(badge.querySelector("svg")).toHaveClass("lucide-circle-alert");
    expect(badge.querySelector("svg")).toHaveAttribute("aria-hidden", "true");
  });

  it("text and reason: the accessible name holds the reason", () => {
    renderInTheme(theme, page());

    expect(screen.getByRole("cell", { name: `Needs attention ${REASON}` })).toBeInTheDocument();
    expect(screen.getByText(REASON)).toHaveClass("sr-only");
  });

  it("shows the reason in a card", () => {
    renderInTheme(theme, page(true));

    expect(screen.getByRole("cell", { name: `Needs attention ${REASON}` })).toBeInTheDocument();
    expect(screen.getByText(REASON)).not.toHaveClass("sr-only");
  });

  it.each([false, true])("axe finds nothing, showReason %s", async (showReason) => {
    const { container } = renderInTheme(theme, page(showReason));

    await expectNoAxeViolations(container);
  });
});
