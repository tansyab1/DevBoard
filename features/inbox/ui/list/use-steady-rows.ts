import { type RefObject, useEffect, useLayoutEffect, useRef } from "react";
import { type PlacedRow, putRowAt, rowOf, rowsInView, scrollTowards } from "./rows-in-page";

/** The place of a row that is not in the page is a guess, and each guess is closer than the one before. */
const MOST_GUESSES = 5;

interface Held {
  readonly rows: readonly PlacedRow[];
  steps: number;
  guesses: number;
}

/**
 * Keeps what the reader sees in place when rows above it leave or arrive. A long list first shows the rows of
 * the old window and then those of the new one, so this looks twice.
 */
export function useSteadyRows(listRef: RefObject<HTMLElement | null>, ids: readonly string[]) {
  const lastIds = useRef(ids);
  const inView = useRef<readonly PlacedRow[]>([]);
  const held = useRef<Held>({ rows: [], steps: 0, guesses: 0 });

  // Without dependencies: each step of the list can move the rows.
  useLayoutEffect(() => {
    const list = listRef.current;
    if (!list) return;
    if (lastIds.current !== ids) {
      held.current = { rows: inView.current, steps: 2, guesses: MOST_GUESSES };
      const now = held.current;
      // All of it happens before the next paint. After that, the page is the reader's again.
      requestAnimationFrame(() => void (now.steps = 0));
    }
    lastIds.current = ids;
    if (held.current.steps > 0) hold(list, ids, held.current);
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

function hold(list: Element, ids: readonly string[], held: Held): void {
  const inPage = held.rows.find(({ id }) => rowOf(list, id));
  const row = rowOf(list, inPage?.id);
  if (inPage && row) {
    held.steps -= 1;
    putRowAt(row, inPage.top);
    return;
  }
  // So many rows have left or come that the new window does not hold it.
  const left = held.rows.find(({ id }) => ids.includes(id));
  if (!left || held.guesses === 0) return;
  held.guesses -= 1;
  scrollTowards(list, ids.indexOf(left.id), left.top);
  // The window follows a scroll. Its own event would come after the paint.
  queueMicrotask(() => window.dispatchEvent(new Event("scroll")));
}
