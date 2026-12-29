import { act, render } from "@testing-library/react";
import { useRef } from "react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { useScrollAnchor } from "./use-scroll-anchor";

/** jsdom has no layout. The list starts at `listTop`, and its rows have these heights. */
const page = { listTop: 300, heights: [50, 50, 50, 50] };
const BARS = 92;
let resized: () => void;
let stopped: boolean;

function List() {
  const listRef = useRef<HTMLUListElement>(null);
  useScrollAnchor(listRef, true);
  return (
    <main>
      <ul ref={listRef}>
        {page.heights.map((_height, index) => (
          <li key={index} data-index={index} />
        ))}
      </ul>
    </main>
  );
}

function scroll(top: number) {
  vi.stubGlobal("scrollY", top);
  act(() => void window.dispatchEvent(new Event("scroll")));
}
const scrollBy = vi.fn(({ top = 0 }: ScrollToOptions) => {
  vi.stubGlobal("scrollY", window.scrollY + top);
});

beforeEach(() => {
  Object.assign(page, { listTop: 300, heights: [50, 50, 50, 50] });
  stopped = false;
  scrollBy.mockClear();
  vi.stubGlobal("scrollY", 0);
  vi.stubGlobal("scrollBy", scrollBy);
  vi.stubGlobal(
    "ResizeObserver",
    class {
      constructor(callback: () => void) {
        resized = callback;
      }
      observe() {
        /* `resized` stands for it. */
      }
      disconnect() {
        stopped = true;
      }
    },
  );
  vi.spyOn(Element.prototype, "getBoundingClientRect").mockImplementation(function (this: Element) {
    const index = Number(this.getAttribute("data-index") ?? 0);
    const above = page.heights.slice(0, index).reduce((sum, height) => sum + height, 0);
    const top = page.listTop + above - window.scrollY;
    return { top, bottom: top + (page.heights[index] ?? 0) } as DOMRect;
  });
  document.documentElement.style.scrollPaddingTop = `${BARS}px`;
  return () => document.documentElement.removeAttribute("style");
});

describe("useScrollAnchor", () => {
  it("scrolls along when something above the row in sight grows", () => {
    render(<List />);
    // The third row is the first one below the bars.
    scroll(300 + 100 - BARS);

    page.listTop += 56;
    resized();
    expect(scrollBy).toHaveBeenLastCalledWith({ top: 56, behavior: "instant" });

    page.heights[0] = 70;
    resized();
    expect(scrollBy).toHaveBeenLastCalledWith({ top: 20, behavior: "instant" });
    expect(scrollBy).toHaveBeenCalledTimes(2);
  });

  it("does nothing for what grows in sight or below, or while the start of the list is in sight", () => {
    render(<List />);
    page.listTop += 56;
    resized();

    scroll(356 + 100 - BARS);
    page.heights[3] = 90;
    resized();

    expect(scrollBy).not.toHaveBeenCalled();
  });

  it("does nothing when the row is gone, or the list has ended above the window", () => {
    render(<List />);
    scroll(300 + 100 - BARS);
    document.querySelector("li[data-index='2']")?.remove();
    page.listTop += 56;
    resized();
    scroll(5_000);
    page.listTop += 56;
    resized();

    expect(scrollBy).not.toHaveBeenCalled();
  });

  describe("when the order changes", () => {
    const rows = () => [...document.querySelectorAll("li")];
    const list = () => document.querySelector("ul") ?? document.body;
    /** Gives every row the height and place of its new position, as a browser would. */
    const layOut = () => rows().forEach((row, index) => row.setAttribute("data-index", `${index}`));
    /** The observer of the rows is told after the change, before the next paint. */
    const settled = () => act(() => Promise.resolve());
    beforeEach(() => {
      page.heights = [50, 50, 50, 50, 50, 50];
      render(<List />);
      // The third row is the first one below the bars.
      scroll(300 + 100 - BARS);
    });

    it("does not follow a row to its new place", async () => {
      list().append(rows()[2] ?? "");
      layOut();
      await settled();
      resized();

      expect(scrollBy).not.toHaveBeenCalled();
    });

    it("does not move when a row from above goes below, and takes the row now in sight", async () => {
      list().append(rows()[0] ?? "");
      layOut();
      await settled();
      resized();
      expect(scrollBy).not.toHaveBeenCalled();

      // The next growth counts from the new place, not from the one before the change.
      page.listTop += 56;
      resized();
      expect(scrollBy).toHaveBeenCalledExactlyOnceWith({ top: 56, behavior: "instant" });
    });

    it("scrolls along with a row that is added above, whatever happens below", async () => {
      rows()[0]?.before(document.createElement("li"));
      rows()
        .at(-1)
        ?.after(rows().at(-2) ?? "");
      layOut();
      await settled();

      expect(scrollBy).toHaveBeenCalledExactlyOnceWith({ top: 50, behavior: "instant" });
    });

    it.each([
      ["at the start", 0],
      ["next to the row in sight", 2],
    ])("scrolls along when a row above is added %s, or removed", async (_where, at) => {
      const added = document.createElement("li");
      rows()[at]?.before(added);
      layOut();
      await settled();
      expect(scrollBy).toHaveBeenLastCalledWith({ top: 50, behavior: "instant" });

      added.remove();
      layOut();
      await settled();
      expect(scrollBy).toHaveBeenLastCalledWith({ top: -50, behavior: "instant" });
      expect(scrollBy).toHaveBeenCalledTimes(2);
    });
  });

  it("stops with the list", () => {
    const { unmount } = render(<List />);
    unmount();

    expect(stopped).toBe(true);
  });
});
