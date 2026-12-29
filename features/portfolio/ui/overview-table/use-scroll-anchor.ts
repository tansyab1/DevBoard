import { type RefObject, useLayoutEffect } from "react";
import { heightOfBars, SMALLEST_MOVE } from "./scroll-place";

/**
 * Keeps the row that the reader sees in place when something above it grows. Not every browser does it, so
 * `overview-table.css` turns off what the browsers do. Long lists have `useRowWindow`.
 */
export function useScrollAnchor(listRef: RefObject<HTMLElement | null>): void {
  useLayoutEffect(() => {
    const list = listRef.current;
    const page = list?.closest("main");
    if (!list || !page) return;

    let anchor: { readonly row: Element; readonly top: number } | undefined;
    const remember = () => {
      const bars = heightOfBars();
      const isAbove = list.getBoundingClientRect().top < bars;
      const row = isAbove
        ? [...list.children].find((each) => each.getBoundingClientRect().bottom > bars)
        : undefined;
      anchor = row && { row, top: row.getBoundingClientRect().top };
    };
    const correct = () => {
      const move = anchor?.row.isConnected
        ? anchor.row.getBoundingClientRect().top - anchor.top
        : 0;
      if (Math.abs(move) >= SMALLEST_MOVE) window.scrollBy({ top: move, behavior: "instant" });
      remember();
    };
    remember();
    const observer = new ResizeObserver(correct);
    observer.observe(page);
    window.addEventListener("scroll", remember, { passive: true });
    return () => {
      observer.disconnect();
      window.removeEventListener("scroll", remember);
    };
  }, [listRef]);
}
