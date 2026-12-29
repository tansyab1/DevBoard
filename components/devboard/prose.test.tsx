import { screen, within } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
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
  <div role="region" tabindex="0" aria-label="Table"><table><thead><tr><th>Item</th></tr></thead><tbody><tr><td>One</td></tr></tbody></table></div>
` as SanitisedHtml;

const SOURCE = "https://github.com/octo/app/blob/main/docs/roadmap.md";

const page = (
  <IntlProvider messages={{ common: CATALOGUE.common }}>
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

  it("the source label comes from common.source", () => {
    const common = { ...CATALOGUE.common, source: "source: {source}" as "from {source}" };
    renderInTheme(
      theme,
      <IntlProvider messages={{ common }}>
        <Prose html={HTML} sourcePath="v1.2.0" sourceHref={SOURCE} />
      </IntlProvider>,
    );

    expect(screen.getByRole("link", { name: "source: v1.2.0 (opens GitHub)" })).toBeVisible();
  });

  it("axe finds nothing", async () => {
    const { container } = renderInTheme(theme, page);

    await expectNoAxeViolations(container);
  });
});

// How they look is checked in a browser. Here: nobody takes them away unseen.
describe("what sets the content apart", () => {
  const content = () =>
    renderInTheme("light", page).container.querySelector("[data-slot=prose-content]");

  it("marks each link that leaves DevBoard, but no footnote and no e-mail address", () => {
    expect(content()).toHaveClass(
      "[&_a[href^=http]]:after:pe-3",
      "[&_a[href^=http]]:after:bg-current",
      "forced-colors:[&_a[href^=http]]:after:bg-[LinkText]",
      "forced-colors:[&_a[href^=http]]:after:forced-color-adjust-none",
    );
  });

  it("keeps the mark on the line of the last word, and silent for a screen reader", () => {
    expect(content()).toHaveClass(String.raw`[&_a[href^=http]]:after:content-['\2060'_/_'']`);
  });

  it("draws the mark without an image, which the content security policy would block", () => {
    expect(content()?.className).not.toContain("url(");
  });

  it("has a line along its whole length, which ends where the content ends", () => {
    expect(content()).toHaveClass("border-l", "pl-4");
  });
});

it("inserts the stored HTML as it is", () => {
  const { container } = renderInTheme("light", page);

  const content = container.querySelector<HTMLElement>("[data-slot=prose-content]");
  expect(content?.innerHTML).toBe(HTML);
  expect(within(content as HTMLElement).getByRole("table")).toBeInTheDocument();
});

describe("the box around a table", () => {
  /** A browser that tells the component when a size has changed. */
  function withSizes() {
    const observers = new Map<ResizeObserver, () => void>();
    const observed: Element[] = [];
    class Observer implements ResizeObserver {
      constructor(callback: ResizeObserverCallback) {
        observers.set(this, () => callback([], this));
      }
      observe(element: Element) {
        observed.push(element);
      }
      unobserve() {}
      disconnect() {
        observers.delete(this);
      }
    }
    vi.stubGlobal("ResizeObserver", Observer);
    vi.spyOn(HTMLElement.prototype, "clientWidth", "get").mockReturnValue(200);
    const width = vi.spyOn(HTMLElement.prototype, "scrollWidth", "get").mockReturnValue(200);
    const resize = (table: number) => {
      width.mockReturnValue(table);
      for (const report of observers.values()) report();
    };
    return { observers, observed, resize };
  }
  const box = () => screen.getByRole("table").parentElement as HTMLElement;
  const attributes = () => box().getAttributeNames().sort();

  it("is a region with a name and a stop for the keyboard only while it scrolls", () => {
    const { observed, resize } = withSizes();
    renderInTheme("light", page);
    expect(observed).toEqual([box(), screen.getByRole("table")]);

    resize(200);
    expect(attributes()).toEqual([]);
    resize(201);
    expect(screen.getByRole("region", { name: "Table" })).toBe(box());
    expect(box()).toHaveAttribute("tabindex", "0");
    resize(200);
    expect(attributes()).toEqual([]);
  });

  it("is watched no longer than it is shown, and then as it was stored", () => {
    const { observers, resize } = withSizes();
    const { container, unmount } = renderInTheme("light", page);
    const content = container.querySelector("[data-slot=prose-content]");
    resize(200);
    unmount();
    expect(observers.size).toBe(0);
    expect(content?.innerHTML).toBe(HTML);
  });

  it("is found again when other HTML is shown", () => {
    const { observers, resize } = withSizes();
    const { rerender } = renderInTheme("light", page);
    const other = HTML.replace("One", "Two") as SanitisedHtml;
    rerender(
      <IntlProvider messages={{ common: CATALOGUE.common }}>
        <Prose html={other} sourcePath="docs/roadmap.md" sourceHref={SOURCE} />
      </IntlProvider>,
    );
    expect(screen.getByRole("cell", { name: "Two" })).toBeInTheDocument();
    expect(observers.size).toBe(1);
    resize(200);
    expect(attributes()).toEqual([]);
  });

  it("has a window of its own, in which words stay whole and no cell is wider than it", () => {
    const { container } = renderInTheme("light", page);
    expect(container.querySelector("[data-slot=prose-content]")).toHaveClass(
      "[&_div]:relative",
      "[&_div]:overflow-x-auto",
      "[&_div]:@container",
      "[&_div]:wrap-break-word",
      "[&_:is(th,td)]:max-w-[100cqi]",
    );
  });
});

it("refuses HTML that nobody marked as sanitised", () => {
  const readme: string = "<img src=x onerror=alert(1)>";

  // @ts-expect-error -- a plain string is not sanitised HTML
  const element = <Prose html={readme} sourcePath="README.md" sourceHref={SOURCE} />;

  expect(element.type).toBe(Prose);
});
