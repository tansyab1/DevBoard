import { screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { CATALOGUE } from "@/i18n/catalogue";
import { IntlProvider } from "@/i18n/intl-provider";
import { expectNoAxeViolations } from "@/tests/helpers/axe";
import { renderInTheme, THEMES } from "@/tests/helpers/theme";
import { StatusBadge } from "./status-badge";

const STATUSES = [
  ["idea", "Idea", "lightbulb"],
  ["building", "Building", "hammer"],
  ["released", "Released", "rocket"],
  ["maintained", "Maintained", "shield-check"],
  ["archived", "Archived", "archive"],
] as const;

const { status, overview, appDetail } = CATALOGUE;

describe.each(THEMES)("StatusBadge in the %s theme", (theme) => {
  it.each(STATUSES)("each state has text and an icon: %s", (name, label, icon) => {
    // Only the namespace that a badge without a source needs.
    renderInTheme(
      theme,
      <IntlProvider messages={{ status }}>
        <StatusBadge status={name} />
      </IntlProvider>,
    );

    const badge = screen.getByText(label);
    expect(badge).toHaveClass(`bg-status-${name}-bg`, `text-status-${name}-fg`);
    expect(badge.querySelector("svg")).toHaveClass(`lucide-${icon}`);
    expect(badge.querySelector("svg")).toHaveAttribute("aria-hidden", "true");
  });

  it("axe finds nothing", async () => {
    const { container } = renderInTheme(
      theme,
      <IntlProvider messages={{ status, overview, appDetail }}>
        {STATUSES.map(([name]) => (
          <StatusBadge key={name} status={name} source="config" />
        ))}
        <StatusBadge status="idea" source="derived" showSource />
        <StatusBadge status="idea" source="config" showSource />
      </IntlProvider>,
    );

    await expectNoAxeViolations(container);
  });
});

describe("the source of a status", () => {
  const renderSource = (source: "derived" | "config", showSource?: boolean) =>
    renderInTheme(
      "light",
      <IntlProvider messages={{ status, overview, appDetail }}>
        <StatusBadge status="maintained" source={source} showSource={showSource} />
      </IntlProvider>,
    ).container;

  it("names the file on S2 when it sets the status, with a prefix for screen readers", () => {
    const container = renderSource("config");

    expect(container).toHaveTextContent("Maintained Status set in .devboard.yml");
    expect(screen.getByText("Status set in")).toHaveClass("sr-only");
    expect(screen.getByText(".devboard.yml")).not.toHaveClass("sr-only");
  });

  it("says nothing on S2 about a derived status", () => {
    expect(renderSource("derived").textContent).toBe("Maintained");
  });

  it.each([
    ["derived", "Maintained Derived"],
    ["config", "Maintained set in .devboard.yml"],
  ] as const)("always shows the source on S3: %s", (source, text) => {
    expect(renderSource(source, true)).toHaveTextContent(text);
  });
});
