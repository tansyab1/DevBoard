import { type RefObject, useEffect, useLayoutEffect, useRef } from "react";
import { type PlacedRow, putRowAt, rowOf, rowsInView } from "./rows-in-page";

/**
 * Keeps what the reader sees in place when rows above it leave or arrive. A long list first shows the rows of
 * the old window and then those of the new one, so this looks twice.
 */
export function useSteadyRows(listRef: RefObject<HTMLElement | null>, ids: readonly string[]) {
  const lastIds = useRef(ids);
  const inView = useRef<readonly PlacedRow[]>([]);
  const held = useRef<{ rows: readonly PlacedRow[]; steps: number }>({ rows: [], steps: 0 });

  // Without dependencies: each step of the list can move the rows.
  useLayoutEffect(() => {
    const list = listRef.current;
    if (!list) return;
    if (lastIds.current !== ids) held.current = { rows: inView.current, steps: 2 };
    lastIds.current = ids;
    if (held.current.steps > 0) {
      held.current.steps -= 1;
      const anchor = held.current.rows.find(({ id }) => rowOf(list, id));
      const row = rowOf(list, anchor?.id);
      if (anchor && row) putRowAt(row, anchor.top);
    }
    inView.current = rowsInView(list);
  });

  useEffect(() => {
    const remember = () => {
      if (listRef.current) inView.current = rowsInView(listRef.current);
    };
    window.addEventListener("scroll", remember, { passive: true });
    return () => window.removeEventListener("scroll", remember);
  }, [listRef]);
}
