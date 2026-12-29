import { type RefObject, useLayoutEffect } from "react";
import { heightOfBars, SMALLEST_MOVE } from "./scroll-place";

/**
 * Keeps the row that the reader sees in place when something above it grows. Not every browser does it, so
 * `overview-table.css` turns off what the browsers do. Long lists have `useRowWindow`.
 */
export function useScrollAnchor(listRef: RefObject<HTMLElement | null>, isOn: boolean): void {
  useLayoutEffect(() => {
    const list = listRef.current;
    const page = list?.closest("main");
    if (!isOn || !list || !page) return;

    let anchor: Anchor | undefined;
    const remember = () => {
      const bars = heightOfBars();
      const isAbove = list.getBoundingClientRect().top < bars;
      const order = [...list.children];
      const row = isAbove
        ? order.find((each) => each.getBoundingClientRect().bottom > bars)
        : undefined;
      anchor = row && { row, top: row.getBoundingClientRect().top, order };
    };
    const correct = () => {
      const move = anchor ? moveOf(anchor, [...list.children]) : 0;
      if (Math.abs(move) >= SMALLEST_MOVE) window.scrollBy({ top: move, behavior: "instant" });
      remember();
    };
    remember();
    const sizes = new ResizeObserver(correct);
    sizes.observe(page);
    // A new order does not always change the size.
    const rows = new MutationObserver(correct);
    rows.observe(list, { childList: true });
    window.addEventListener("scroll", remember, { passive: true });
    return () => {
      sizes.disconnect();
      rows.disconnect();
      window.removeEventListener("scroll", remember);
    };
  }, [listRef, isOn]);
}

interface Anchor {
  readonly row: Element;
  readonly top: number;
  readonly order: readonly Element[];
}

/** How far the row was pushed. In a new order it has moved itself, and the page must not go after it. */
function moveOf({ row, top, order }: Anchor, now: readonly Element[]): number {
  const [before, after] = [new Set(order), new Set(now)];
  if (!after.has(row)) return 0;
  const stayed = now.filter((each) => before.has(each));
  const isSameOrder = order
    .filter((each) => after.has(each))
    .every((each, i) => each === stayed[i]);
  return isSameOrder ? row.getBoundingClientRect().top - top : 0;
}
