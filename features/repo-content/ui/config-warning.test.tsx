import { render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { CATALOGUE } from "@/i18n/catalogue";
import { IntlProvider } from "@/i18n/intl-provider";
import { expectNoAxeViolations } from "@/tests/helpers/axe";
import { renderInTheme, THEMES } from "@/tests/helpers/theme";
import type { ConfigWarning } from "../application";
import { ConfigWarningAlert } from "./config-warning";

vi.mock("@/platform/db", () => ({}));

const pageOf = (warning: ConfigWarning) => (
  <IntlProvider messages={{ appDetail: CATALOGUE.appDetail }}>
    <main>
      <ConfigWarningAlert warning={warning} />
    </main>
  </IntlProvider>
);
const VALUES = "idea, building, released, maintained or archived";
const parsed = (why: string) => `\`.devboard.yml\` couldn't be parsed${why}. Using derived values.`;

describe("the warning names what is wrong", () => {
  it.each<[ConfigWarning, string]>([
    [{ code: "unknown_key", line: 4, key: "stauts" }, parsed(" (line 4: unknown key `stauts`)")],
    [{ code: "failed", line: 12_345 }, parsed(" (line 12345: the content isn't valid)")],
    [{ code: "failed" }, parsed("")],
    [{ code: "invalid_status", line: 1 }, parsed(` (line 1: the status must be ${VALUES})`)],
    [{ code: "invalid_link", line: 3 }, parsed(" (line 3: the link isn't a web address)")],
    [
      { code: "too_large" },
      "`.devboard.yml` was ignored: it is larger than 1 MB. Using derived values.",
    ],
  ])("%j", (warning, text) => {
    render(pageOf(warning));
    const alert = screen.getByRole("status");
    expect(alert).toHaveTextContent(text);
    expect(alert).toHaveAttribute("data-variant", "warning");
    // A key can be longer than a phone is wide.
    expect(alert.querySelector("[data-slot=alert-description]")).toHaveClass("wrap-anywhere");
  });

  it("a key is text, and never markup or a part of the message", () => {
    const key = "<b>{line}</b> `x`";
    const { container } = render(pageOf({ code: "unknown_key", line: 1, key }));
    expect(container).toHaveTextContent(`unknown key \`${key}\``);
    expect(container.querySelector("b")).toBeNull();
    expect(screen.getByText(key).tagName).toBe("BDI");
  });
});

it.each(THEMES)("has no axe finding in the %s theme", async (theme) => {
  renderInTheme(theme, pageOf({ code: "unknown_key", line: 4, key: "stauts" }));
  await expectNoAxeViolations(document.body);
});
