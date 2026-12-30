import { type RefObject, useEffect, useLayoutEffect, useRef, useState } from "react";
import { putRowAt, rowOf, rowsInView } from "./rows-in-page";

/** Safari refuses more than 100 changes of the history in 30 seconds. */
const SAVE_PAUSE_MS = 400;
/** After one of these, the owner does not wait for the old place any more. */
const USER_ACTIONS = ["wheel", "touchstart", "pointerdown", "keydown"] as const;

/** The first row in view, or how far the page is scrolled while the list is still below the bars. */
type Place =
  | { readonly item: string; readonly index: number; readonly top: number }
  | { readonly page: number };

const isNumber = (value: unknown): value is number => Number.isFinite(value);

/** The history is not checked by anything, so this reads only what `placeNow` can have written. */
function readPlace(): Place | undefined {
  const state = window.history.state as { inboxPlace?: Record<string, unknown> | null } | null;
  const { item, index, top, page } = state?.inboxPlace ?? {};
  if (isNumber(page)) return { page };
  if (typeof item !== "string" || !isNumber(index) || !isNumber(top)) return undefined;
  return { item, index, top };
}

function placeNow(list: Element, ids: readonly string[]): Place {
  const [first] = rowsInView(list);
  if (!first) return { page: window.scrollY };
  return { item: first.id, index: ids.indexOf(first.id), top: first.top };
}

export interface SavedPlaceOptions {
  readonly listRef: RefObject<HTMLElement | null>;
  readonly ids: readonly string[];
  readonly hasMore: boolean;
  readonly isLoading: boolean;
  readonly hasFailed: boolean;
  readonly loadMore: () => void;
}

/**
 * Keeps the place in the entry of the history, and goes back to it after a reload or with Back. The browser can
 * do this only for what is in the page when it tries, and the further pages of the list come later.
 *
 * Returns whether the page is still on its way to the place. A place that is not in the list any more is the one
 * with the same number.
 */
export function useSavedPlace(options: SavedPlaceOptions): boolean {
  const { listRef, ids } = options;
  // The server does not know it, and nothing on the page shows it.
  const [goal, setGoal] = useState(() => (typeof window === "undefined" ? undefined : readPlace()));
  const now = useRef({ ids, isSearching: goal !== undefined });

  useLayoutEffect(() => {
    window.history.scrollRestoration = "manual";
    return () => void (window.history.scrollRestoration = "auto");
  }, []);

  // Without dependencies: each step of the list can bring the row.
  useLayoutEffect(() => {
    now.current = { ids, isSearching: goal !== undefined };
    if (!goal) return;
    if ("page" in goal) window.scrollTo({ top: goal.page, behavior: "instant" });
    else if (!hasArrived(goal, options)) return;
    queueMicrotask(() => setGoal(undefined));
  });

  useEffect(() => {
    if (!goal) return;
    const stay = () => setGoal(undefined);
    USER_ACTIONS.forEach((action) => window.addEventListener(action, stay, { passive: true }));
    return () => USER_ACTIONS.forEach((action) => window.removeEventListener(action, stay));
  }, [goal]);

  useEffect(() => {
    const { href } = window.location;
    let pause: ReturnType<typeof setTimeout> | undefined;
    const save = () => {
      clearTimeout(pause);
      const list = listRef.current;
      // The entry of another page has another place.
      if (!list || now.current.isSearching || window.location.href !== href) return;
      const place = placeNow(list, now.current.ids);
      if (JSON.stringify(place) === JSON.stringify(readPlace())) return;
      window.history.replaceState({ ...window.history.state, inboxPlace: place }, "");
    };
    const saveLater = () => {
      clearTimeout(pause);
      pause = setTimeout(save, SAVE_PAUSE_MS);
    };
    saveLater();
    window.addEventListener("scroll", saveLater, { passive: true });
    window.addEventListener("pagehide", save);
    // Before a link leads away.
    window.addEventListener("click", save, { capture: true });
    return () => {
      clearTimeout(pause);
      window.removeEventListener("scroll", saveLater);
      window.removeEventListener("pagehide", save);
      window.removeEventListener("click", save, { capture: true });
    };
  }, [listRef]);

  return goal !== undefined;
}

/** Goes to the row, or asks for the next page if the row may be there. */
function hasArrived(
  goal: Extract<Place, { item: string }>,
  { listRef, ids, hasMore, isLoading, hasFailed, loadMore }: SavedPlaceOptions,
): boolean {
  const isListed = ids.includes(goal.item);
  if (!isListed && ids.length <= goal.index && hasMore && !hasFailed) {
    if (!isLoading) loadMore();
    return false;
  }
  const nearest = ids[Math.max(0, Math.min(goal.index, ids.length - 1))];
  const row = rowOf(listRef.current, isListed ? goal.item : nearest);
  if (row) putRowAt(row, goal.top);
  return true;
}
