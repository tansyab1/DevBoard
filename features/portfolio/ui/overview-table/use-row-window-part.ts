import { type RefObject, useEffect, useState } from "react";
import { loadRowWindow } from "./load-row-window";
import type { RowWindow, Start } from "./row-window";

/** After this time without the part, every row shows, so that no reader looks at an empty place. */
const LONGEST_WAIT_MS = 3_000;

interface Part {
  readonly RowWindow: typeof RowWindow;
  readonly start: Start;
}

/**
 * The part that chooses the rows of a long list. If it does not load, or not in time, the list shows every
 * row: slower, but the same.
 */
export function useRowWindowPart(
  isNeeded: boolean,
  listRef: RefObject<HTMLElement | null>,
  onFocused: (id: string | undefined) => void,
): { readonly part: Part | undefined; readonly hasFailed: boolean } {
  const [part, setPart] = useState<Part>();
  const [hasFailed, setHasFailed] = useState(false);

  useEffect(() => {
    if (!isNeeded) return;
    let isWaiting = true;
    const stop = () => {
      isWaiting = false;
      clearTimeout(timer);
    };
    const giveUp = () => {
      if (!isWaiting) return;
      stop();
      setHasFailed(true);
    };
    const timer = setTimeout(giveUp, LONGEST_WAIT_MS);
    loadRowWindow().then((loaded) => {
      const list = listRef.current;
      if (!isWaiting || !list) return;
      stop();
      // The focus may have come before React heard of it.
      const focused = list.querySelector<HTMLElement>("[data-app]:focus-within");
      if (focused) onFocused(focused.dataset.app);
      setPart({ RowWindow: loaded.RowWindow, start: measureStart(list) });
    }, giveUp);
    return stop;
  }, [isNeeded, listRef, onFocused]);

  return { part, hasFailed };
}

function measureStart(list: HTMLElement): Start {
  const rows = [...list.querySelectorAll<HTMLElement>("[data-app]")];
  return {
    top: list.getBoundingClientRect().top + window.scrollY,
    heights: new Map(
      rows
        .map((row) => [String(row.dataset.app), row.getBoundingClientRect().height] as const)
        .filter(([, height]) => height > 0),
    ),
  };
}
