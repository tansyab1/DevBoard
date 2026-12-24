import { act, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { expectNoAxeViolations } from "@/tests/helpers/axe";
import { focusOverrides, renderInTheme, THEMES } from "@/tests/helpers/theme";
import { Tabs, TabsContent, TabsList, type TabsProps, TabsTrigger } from "./tabs";

const NAMES = ["Overview", "Releases", "Community", "Trends"];

const AppTabs = ({ disabled, ...props }: TabsProps & { disabled?: string }) => (
  <Tabs defaultValue="Overview" {...props}>
    <TabsList aria-label="App sections">
      {NAMES.map((name) => (
        <TabsTrigger key={name} value={name} disabled={name === disabled}>
          {name}
        </TabsTrigger>
      ))}
    </TabsList>
    {NAMES.map((name) => (
      <TabsContent key={name} value={name}>
        {name} panel
      </TabsContent>
    ))}
  </Tabs>
);

const tab = (name: string) => screen.getByRole("tab", { name });
const list = () => screen.getByRole("tablist");
const indicator = (name: string) =>
  tab(name).querySelector<HTMLElement>("[data-slot=tabs-indicator]");

/** jsdom has no layout: every tab is 100 px wide, in a list of 150 px. */
function layOut() {
  const left = (element: Element) =>
    NAMES.findIndex((name) => element.closest("[role=tab]")?.textContent === name) * 100;
  vi.spyOn(HTMLElement.prototype, "offsetLeft", "get").mockImplementation(function (
    this: HTMLElement,
  ) {
    return left(this);
  });
  vi.spyOn(HTMLElement.prototype, "offsetWidth", "get").mockReturnValue(100);
  vi.spyOn(Element.prototype, "clientWidth", "get").mockReturnValue(150);
  vi.spyOn(Element.prototype, "getBoundingClientRect").mockImplementation(function (this: Element) {
    return new DOMRect(left(this), 0, 100, 2);
  });
}

type Seen = { target: Element; intersectionRatio: number };
let report: (entries: Seen[]) => void;

beforeEach(() => {
  vi.stubGlobal(
    "IntersectionObserver",
    class {
      constructor(callback: (entries: Seen[]) => void) {
        report = callback;
      }
      observe() {}
      disconnect() {}
    },
  );
  vi.stubGlobal(
    "DOMRect",
    class {
      constructor(
        readonly left: number,
        readonly top: number,
        readonly width: number,
        readonly height: number,
      ) {}
    },
  );
});
afterEach(() => vi.restoreAllMocks());

describe.each(THEMES)("Tabs in the %s theme", (theme) => {
  it("keyboard follows the APG pattern", async () => {
    const user = userEvent.setup();
    const onValueChange = vi.fn();
    renderInTheme(theme, <AppTabs onValueChange={onValueChange} />);

    await user.tab();
    expect(tab("Overview")).toHaveFocus();

    for (const [key, name] of [
      ["{ArrowRight}", "Releases"],
      ["{End}", "Trends"],
      ["{ArrowRight}", "Overview"],
      ["{ArrowLeft}", "Trends"],
      ["{Home}", "Overview"],
    ] as const) {
      await user.keyboard(key);
      // Automatic activation, and focus stays on the tab.
      expect(tab(name)).toHaveFocus();
      expect(tab(name)).toHaveAttribute("aria-selected", "true");
      expect(screen.getByRole("tabpanel")).toHaveTextContent(`${name} panel`);
      expect(onValueChange).toHaveBeenLastCalledWith(name);
    }

    await user.tab();
    expect(screen.getByRole("tabpanel", { name: "Overview" })).toHaveFocus();
  });

  it("a press selects a tab", async () => {
    const user = userEvent.setup();
    renderInTheme(theme, <AppTabs />);

    await user.click(tab("Community"));

    expect(tab("Community")).toHaveAttribute("aria-selected", "true");
    expect(tab("Overview")).toHaveAttribute("aria-selected", "false");
  });

  it("a disabled tab is skipped", async () => {
    const user = userEvent.setup();
    renderInTheme(theme, <AppTabs disabled="Releases" />);

    await user.tab();
    await user.keyboard("{ArrowRight}");

    expect(tab("Releases")).toBeDisabled();
    expect(tab("Community")).toHaveFocus();
  });

  it("weight and an underline show the active tab, not colour alone", () => {
    renderInTheme(theme, <AppTabs />);

    for (const name of NAMES) {
      expect(tab(name)).toHaveClass("aria-selected:font-semibold");
      // A border stays visible in forced-colours mode, a background does not.
      expect(indicator(name)).toHaveClass(
        "border-b-(length:--border-width-indicator)",
        "border-primary",
        "invisible",
        "group-aria-selected/tab:visible",
      );
    }
  });

  it("the tabs stay on one line of 44 px that scrolls", () => {
    renderInTheme(theme, <AppTabs />);

    expect(list()).toHaveClass("h-(--shell-tab-list-height)", "overflow-x-auto");
    expect(list()).not.toHaveClass("flex-wrap");
    for (const name of NAMES) expect(tab(name)).toHaveClass("shrink-0", "whitespace-nowrap");
  });

  it("the active tab scrolls into view, at first and after a change from outside", async () => {
    layOut();
    const { rerender } = renderInTheme(theme, <AppTabs value="Trends" />);
    expect(list().scrollLeft).toBe(275);

    rerender(<AppTabs value="Releases" />);
    await act(async () => {});

    expect(list().scrollLeft).toBe(75);
  });

  it("the indicator slides from the last tab with a transform", async () => {
    layOut();
    const { rerender } = renderInTheme(theme, <AppTabs value="Trends" />);
    const slid: string[] = [];
    const target = indicator("Releases");
    const style = target?.style;
    if (!style) throw new Error("no indicator");
    vi.spyOn(style, "transform", "set").mockImplementation((value) => void slid.push(value));

    rerender(<AppTabs value="Releases" />);
    await act(async () => {});

    expect(slid).toEqual(["translateX(200px) scaleX(1)", ""]);
    // globals.css limits transitions to opacity under reduced motion, so it does not slide there.
    expect(target).toHaveClass("transition-transform", "duration-(--motion-duration-normal)");
  });

  it("a fade marks the side with hidden tabs", () => {
    renderInTheme(theme, <AppTabs />);
    expect(list()).not.toHaveAttribute("data-overflow-left");
    expect(list()).not.toHaveAttribute("data-overflow-right");

    act(() =>
      report([
        { target: tab("Overview"), intersectionRatio: 1 },
        { target: tab("Trends"), intersectionRatio: 0.2 },
      ]),
    );
    expect(list()).not.toHaveAttribute("data-overflow-left");
    expect(list()).toHaveAttribute("data-overflow-right");

    act(() =>
      report([
        { target: tab("Overview"), intersectionRatio: 0 },
        { target: tab("Trends"), intersectionRatio: 1 },
      ]),
    );
    expect(list()).toHaveAttribute("data-overflow-left");
    expect(list()).not.toHaveAttribute("data-overflow-right");
  });

  it("a list without tabs renders", () => {
    renderInTheme(
      theme,
      <Tabs>
        <TabsList aria-label="Empty" />
      </Tabs>,
    );

    expect(list()).toBeEmptyDOMElement();
  });

  it("axe finds nothing and no class changes the focus style", async () => {
    const { container } = renderInTheme(theme, <AppTabs disabled="Trends" />);

    await expectNoAxeViolations(container);
    expect(focusOverrides(container)).toEqual([]);
  });
});
