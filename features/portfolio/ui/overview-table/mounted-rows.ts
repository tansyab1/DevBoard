import { MOST_ROWS_WITHOUT_WINDOW } from "./view";

/**
 * Rows on each side of the focused one that stay, so that Tab and Shift+Tab always find the next. As many
 * stay beside the first and the last row, where the focus arrives from outside the list.
 */
export const NEIGHBOURS = 5;

/** The rows of a long list that must be in the page: those near the window, and those for the focus. */
export function mountedRows(near: readonly number[], count: number, focused: number): number[] {
  if (count <= MOST_ROWS_WITHOUT_WINDOW) return Array.from({ length: count }, (_, index) => index);
  const steps = Array.from({ length: 2 * NEIGHBOURS + 1 }, (_, step) => step - NEIGHBOURS);
  const kept = [0, count - 1, ...(focused < 0 ? [] : [focused])]
    .flatMap((row) => steps.map((step) => row + step))
    .filter((index) => index >= 0 && index < count);
  return [...new Set([...near, ...kept])].toSorted((a, b) => a - b);
}
