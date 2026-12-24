import { act, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { expectNoAxeViolations } from "@/tests/helpers/axe";
import { focusOverrides, renderInTheme, THEMES } from "@/tests/helpers/theme";
import { ScrollArea } from "./scroll-area";

let contentHeight: number;
let observers: Map<Element, () => void>;

const viewport = () => document.querySelector("[data-slot=scroll-area-viewport]") as HTMLElement;
const scrollbar = () => document.querySelector("[data-slot=scroll-area-scrollbar]");
const thumb = () => document.querySelector("[data-slot=scroll-area-thumb]");

/** The browser reports the new size of the content, which does not change the size of the area. */
const grow = (height: number) =>
  act(async () => {
    contentHeight = height;
    observers.get(viewport().firstElementChild as Element)?.();
    // Radix waits for a frame.
    await new Promise((resolve) => requestAnimationFrame(resolve));
  });

beforeEach(() => {
  contentHeight = 100;
  observers = new Map();
  vi.spyOn(HTMLElement.prototype, "offsetHeight", "get").mockReturnValue(200);
  vi.spyOn(Element.prototype, "clientHeight", "get").mockReturnValue(200);
  vi.spyOn(Element.prototype, "scrollHeight", "get").mockImplementation(() => contentHeight);
  vi.stubGlobal(
    "ResizeObserver",
    class {
      constructor(private readonly callback: () => void) {}
      observe(element: Element) {
        const earlier = observers.get(element);
        observers.set(element, () => {
          earlier?.();
          this.callback();
        });
        this.callback();
      }
      unobserve() {}
      disconnect() {}
    },
  );
});

const Example = () => (
  <ScrollArea aria-label="Apps" className="h-50">
    <p>48 apps</p>
  </ScrollArea>
);

describe.each(THEMES)("ScrollArea in the %s theme", (theme) => {
  it("every state renders: short content is no stop for Tab, long content is", async () => {
    const user = userEvent.setup();
    renderInTheme(theme, <Example />);

    expect(screen.queryByRole("region")).toBeNull();
    expect(scrollbar()).toBeNull();
    await user.tab();
    expect(document.body).toHaveFocus();

    await grow(900);
    await waitFor(() => expect(scrollbar()).toBeInTheDocument());
    await user.tab();
    expect(screen.getByRole("region", { name: "Apps" })).toHaveFocus();
    expect(viewport()).toHaveFocus();

    await grow(100);
    expect(screen.queryByRole("region")).toBeNull();
  });

  it("axe finds nothing, and no class changes the focus style", async () => {
    const { container } = renderInTheme(theme, <Example />);
    await grow(900);

    await expectNoAxeViolations(container);
    expect(focusOverrides(container)).toEqual([]);
  });
});

describe("ScrollArea", () => {
  it("takes its name from another element too", async () => {
    renderInTheme(
      "light",
      <>
        <h2 id="title">Hidden apps</h2>
        <ScrollArea aria-labelledby="title">Text</ScrollArea>
      </>,
    );
    await grow(900);

    expect(screen.getByRole("region", { name: "Hidden apps" })).toBeInTheDocument();
  });

  it("lets the page scroll on when it is at its end", async () => {
    renderInTheme("light", <Example />);
    await grow(900);

    expect(viewport().className).not.toContain("overscroll");
  });

  it("the thumb has the colour of a control and an edge in forced colours", async () => {
    renderInTheme("light", <Example />);
    await grow(900);

    await waitFor(() => expect(thumb()).toBeInTheDocument());
    expect(thumb()).toHaveClass("bg-input", "forced-colors:border-4");
  });
});
