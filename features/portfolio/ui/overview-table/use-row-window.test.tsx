import { act, render } from "@testing-library/react";
import { useRef } from "react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { useRowWindow } from "./use-row-window";

/** jsdom has no layout, so these tests give the places and sizes that a browser would. */
const page = { listTop: 300, height: 53, isShown: true };
let resized: Map<Element, ResizeObserverCallback>;

class FakeObserver implements ResizeObserver {
  constructor(private readonly callback: ResizeObserverCallback) {}
  observe(element: Element) {
    resized.set(element, this.callback);
  }
  unobserve(element: Element) {
    resized.delete(element);
  }
  disconnect() {
    resized.clear();
  }
}

function report(element: Element, blockSize: number) {
  const callback = resized.get(element);
  if (!callback) throw new Error("Nobody observes this element");
  const entry = { target: element, borderBoxSize: [{ blockSize, inlineSize: 0 }] };
  act(() => callback([entry as unknown as ResizeObserverEntry], {} as ResizeObserver));
}

const IDS = Array.from({ length: 200 }, (_, index) => `id-${index}`);

const estimate = () => 53;

function List({ gap }: { gap?: number }) {
  const listRef = useRef<HTMLUListElement>(null);
  const { rows, after, measure } = useRowWindow({
    ...{ ids: IDS, estimate, listRef, top: 300 },
    ...(gap !== undefined && { gap }),
  });
  return (
    <main>
      <ul ref={listRef} data-after={after}>
        {rows.map(({ index, id, before }) => (
          <li key={id} ref={measure} data-index={index} data-before={before} />
        ))}
      </ul>
    </main>
  );
}

const find = (selector: string): HTMLElement => {
  const element = document.querySelector<HTMLElement>(selector);
  if (!element) throw new Error(`Nothing matches ${selector}`);
  return element;
};
const list = () => find("ul");
const row = (index: number) => find(`li[data-index="${index}"]`);
/** The first row after the 6 that are always there. */
const firstInWindow = () => find("li:nth-of-type(7)");
const firstIndex = () => Number(firstInWindow().dataset.index);
const main = () => find("main");

let scrollBy: ReturnType<typeof vi.fn>;
let scrollTo: ReturnType<typeof vi.fn>;

function scroll(top: number) {
  vi.stubGlobal("scrollY", top);
  act(() => void window.dispatchEvent(new Event("scroll")));
}

beforeEach(() => {
  Object.assign(page, { listTop: 300, height: 53, isShown: true });
  resized = new Map();
  vi.stubGlobal("ResizeObserver", FakeObserver);
  vi.stubGlobal("scrollY", 0);
  scrollBy = vi.fn((_: number | ScrollToOptions) => {
    const by = typeof _ === "number" ? 0 : (_.top ?? 0);
    vi.stubGlobal("scrollY", window.scrollY + by);
  });
  scrollTo = vi.fn(({ top = 0 }: ScrollToOptions) => {
    vi.stubGlobal("scrollY", top);
  });
  vi.spyOn(document.documentElement, "scrollHeight", "get").mockReturnValue(12_000);
  vi.stubGlobal("scrollBy", scrollBy);
  vi.stubGlobal("scrollTo", scrollTo);
  vi.spyOn(Element.prototype, "getClientRects").mockImplementation(
    () => (page.isShown ? [{}] : []) as unknown as DOMRectList,
  );
  vi.spyOn(Element.prototype, "getBoundingClientRect").mockImplementation(function (this: Element) {
    const top = page.listTop - window.scrollY;
    return { top, height: page.isShown ? page.height : 0 } as DOMRect;
  });
  document.documentElement.style.scrollPaddingTop = "92px";
  return () => document.documentElement.removeAttribute("style");
});

describe("useRowWindow", () => {
  it("counts from the top of the list, not of the page", () => {
    render(<List />);

    scroll(300 + 53 * 50);

    // 5 rows more than the window shows.
    expect(firstIndex()).toBe(45);
    expect(row(45)).toHaveAttribute("data-before", String(39 * 53));
    // The last rows are always there too.
    expect(row(199)).toBeInTheDocument();
    expect(Number(row(194).dataset.before)).toBeGreaterThan(53 * 100);
    expect(list().dataset.after).toBe("0");
  });

  it("keeps the rows in place when one grows above the window or behind the bars", () => {
    render(<List />);
    scroll(300 + 53 * 50);
    scrollTo.mockClear();

    // The one behind the bars. The library alone corrects only for rows that end above the window.
    report(row(50), 116);

    const [target] = scrollTo.mock.calls.at(-1) as [ScrollToOptions];
    expect(target.top).toBeCloseTo(300 + 53 * 50 + 63);
  });

  it.each([0, 300 + 53 * 50])("starts at %s px without a scroll, even to the same place", (top) => {
    vi.stubGlobal("scrollY", top);

    render(<List />);

    expect(scrollTo).not.toHaveBeenCalled();
  });

  it("does not move for a row that grows in sight", () => {
    render(<List />);
    scroll(300 + 53 * 50);
    scrollTo.mockClear();

    report(row(55), 116);

    expect(scrollTo).not.toHaveBeenCalled();
  });

  it("keeps sizes that are no whole pixel", () => {
    render(<List />);
    scroll(300 + 53 * 50);

    report(row(45), 48.5);

    scroll(300 + 53 * 80);
    const before = Number(firstInWindow().dataset.before);
    expect(before % 53).toBeCloseTo(48.5);
  });

  it("scrolls along when something above the list grows", () => {
    render(<List />);
    scroll(300 + 53 * 50);
    page.listTop = 356;

    report(main(), 0);

    expect(scrollBy).toHaveBeenCalledExactlyOnceWith({ top: 56, behavior: "instant" });
    expect(firstIndex()).toBe(45);
    report(main(), 0);
    expect(scrollBy).toHaveBeenCalledTimes(1);
  });

  it("does not scroll along while the list is not reached yet", () => {
    render(<List />);
    page.listTop = 356;

    report(main(), 0);

    expect(scrollBy).not.toHaveBeenCalled();
  });

  it("a list that the style sheet hides keeps its sizes and moves nothing", () => {
    render(<List />);
    scroll(300 + 53 * 50);
    const mounted = document.querySelectorAll("li").length;
    page.isShown = false;
    page.listTop = 0;

    report(main(), 0);
    report(row(50), 0);

    expect(document.querySelectorAll("li")).toHaveLength(mounted);
    expect(scrollBy).not.toHaveBeenCalled();

    // Shown again somewhere else: that is no growth above it.
    Object.assign(page, { isShown: true, listTop: 500 });
    report(main(), 0);
    expect(scrollBy).not.toHaveBeenCalled();
  });

  it("corrects for rows above the window also without bars", () => {
    document.documentElement.style.scrollPaddingTop = "";
    render(<List />);
    scroll(300 + 53 * 50);
    scrollTo.mockClear();

    report(row(50), 116);
    expect(scrollTo).not.toHaveBeenCalled();
    report(row(48), 116);
    expect(scrollTo).toHaveBeenCalledTimes(1);
  });

  it("an empty list has no room before or after its rows", () => {
    function Empty() {
      const { rows, after } = useRowWindow({ ids: [], estimate, listRef: useRef(null), top: 0 });
      return <p>{JSON.stringify([rows, after])}</p>;
    }
    render(<Empty />);

    expect(find("p")).toHaveTextContent("[[],0]");
    expect(resized.size).toBe(0);
  });

  it("works outside a page", () => {
    function Alone() {
      const listRef = useRef<HTMLOListElement>(null);
      const { rows } = useRowWindow({ ids: IDS, estimate, listRef, top: 0 });
      return <ol ref={listRef} data-rows={rows.length} />;
    }

    render(<Alone />);

    expect(Number(find("ol").dataset.rows)).toBeGreaterThan(5);
    expect(resized.size).toBe(0);
  });

  it("counts the gaps between the rows, and leaves the one beside each row to the style", () => {
    const { rerender } = render(<List gap={12} />);
    scroll(300 + 100 * 65);

    // With 53 px and no gap this place would belong to row 122.
    expect(firstIndex()).toBe(95);
    // 89 rows are left out behind the first 6, each with the gap after it.
    expect(firstInWindow()).toHaveAttribute("data-before", String(89 * 65));
    expect(row(96)).toHaveAttribute("data-before", "0");
    // Nothing is above the first row.
    expect(row(0)).toHaveAttribute("data-before", "0");
    expect(list()).toHaveAttribute("data-after", "0");

    rerender(<List />);
    scroll(300 + 100 * 53);
    expect(firstIndex()).toBe(95);
    expect(firstInWindow()).toHaveAttribute("data-before", String(89 * 53));
  });
});
