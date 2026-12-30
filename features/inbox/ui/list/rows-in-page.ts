/** Smaller differences come from rounding. */
const SMALLEST_MOVE = 0.5;

/** The rows of the list that are in the page. Each names its item in `data-item`. */
export const rowsOf = (list: Element) => [...list.querySelectorAll<HTMLElement>("[data-item]")];
export const rowOf = (list: Element | null, id: string | undefined) =>
  list ? rowsOf(list).find((row) => row.dataset.item === id) : undefined;

/** The lower edge of the bars over the page, with the space that it keeps free below them (app/shell.css). */
const heightOfBars = () =>
  parseFloat(getComputedStyle(document.documentElement).scrollPaddingTop) || 0;

export interface PlacedRow {
  readonly id: string;
  /** The place in the window in px. */
  readonly top: number;
}

/** The rows from the first one that the reader sees, if the page is scrolled into the list. */
export function rowsInView(list: Element): readonly PlacedRow[] {
  const bars = heightOfBars();
  if (list.getBoundingClientRect().top >= bars) return [];
  const placed = rowsOf(list).map((row) => ({ row, place: row.getBoundingClientRect() }));
  return placed
    .filter(({ place }) => place.bottom > bars && place.top < window.innerHeight)
    .map(({ row, place }) => ({ id: String(row.dataset.item), top: place.top }));
}

/** Scrolls so that the row is at this place of the window. */
export function putRowAt(row: Element, top: number): void {
  const move = row.getBoundingClientRect().top - top;
  if (Math.abs(move) >= SMALLEST_MOVE) window.scrollBy({ top: move, behavior: "instant" });
}

/** Scrolls so that the row with this number, which is not in the page, is about at this place of the window. */
export function scrollTowards(list: Element, index: number, top: number): void {
  const placed = rowsOf(list).map((row) => ({
    index: Number(row.dataset.index),
    place: row.getBoundingClientRect(),
  }));
  const distanceOf = (row: { index: number }) => Math.abs(row.index - index);
  const [nearest] = placed.toSorted((one, other) => distanceOf(one) - distanceOf(other));
  if (!nearest) return;
  const height = placed.reduce((sum, { place }) => sum + place.height, 0) / placed.length;
  const guess = nearest.place.top + (index - nearest.index) * height;
  window.scrollBy({ top: guess - top, behavior: "instant" });
}

/** Its title is the first link, unless the item has no address on GitHub. */
export const focusRow = (row: Element | undefined) =>
  row?.querySelector<HTMLElement>("a, button")?.focus();

/** For when no row can take the focus. A heading takes it only with a `tabindex`. */
export function focusHeading(): void {
  const heading = document.querySelector<HTMLElement>("main h1");
  heading?.setAttribute("tabindex", "-1");
  heading?.focus();
}
