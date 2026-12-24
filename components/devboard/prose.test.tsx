import { screen, within } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { CATALOGUE } from "@/i18n/catalogue";
import { IntlProvider } from "@/i18n/intl-provider";
import type { SanitisedHtml } from "@/lib/sanitised-html";
import { expectNoAxeViolations } from "@/tests/helpers/axe";
import { renderInTheme, THEMES } from "@/tests/helpers/theme";
import { Prose } from "./prose";

/** What the pipeline of ADR-0006 stores for a file that starts with `# Roadmap`. */
const HTML = `
  <h3 id="user-content-roadmap">Roadmap</h3>
  <p>Read <a href="https://example.com/docs" target="_blank" rel="noopener noreferrer">the plan</a>
  and run <code>pnpm test</code>.</p>
  <h4>Version 2</h4>
  <ul><li>Export</li><li>Đồng bộ 🚀</li></ul>
  <pre><code>const answer = 42;</code></pre>
  <blockquote><p>Later</p></blockquote>
  <table><thead><tr><th>Item</th></tr></thead><tbody><tr><td>One</td></tr></tbody></table>
` as SanitisedHtml;

const SOURCE = "https://github.com/octo/app/blob/main/docs/roadmap.md";

const page = (
  <IntlProvider messages={{ appDetail: CATALOGUE.appDetail, common: CATALOGUE.common }}>
    <Prose html={HTML} sourcePath="docs/roadmap.md" sourceHref={SOURCE} />
  </IntlProvider>
);

describe.each(THEMES)("Prose in the %s theme", (theme) => {
  it("headings start at h3", () => {
    renderInTheme(theme, page);

    const levels = screen.getAllByRole("heading").map((heading) => heading.tagName);
    expect(levels).toEqual(["H3", "H4"]);
  });

  it("names the source with a link before the content", () => {
    renderInTheme(theme, page);

    const [first, second] = screen.getAllByRole("link");
    expect(first).toHaveAccessibleName("from docs/roadmap.md (opens GitHub)");
    expect(first).toHaveAttribute("href", SOURCE);
    expect(first).toHaveAttribute("target", "_blank");
    expect(first).toHaveAttribute("rel", "noopener noreferrer");
    expect(first?.querySelector("svg")).toHaveAttribute("aria-hidden", "true");
    expect(second).toHaveAccessibleName("the plan");
  });

  it("axe finds nothing", async () => {
    const { container } = renderInTheme(theme, page);

    await expectNoAxeViolations(container);
  });
});

it("inserts the stored HTML as it is", () => {
  const { container } = renderInTheme("light", page);

  const content = container.querySelector<HTMLElement>("[data-slot=prose-content]");
  expect(content?.innerHTML).toBe(HTML);
  expect(within(content as HTMLElement).getByRole("table")).toBeInTheDocument();
});

it("refuses HTML that nobody marked as sanitised", () => {
  const readme: string = "<img src=x onerror=alert(1)>";

  // @ts-expect-error -- a plain string is not sanitised HTML
  const element = <Prose html={readme} sourcePath="README.md" sourceHref={SOURCE} />;

  expect(element.type).toBe(Prose);
});
