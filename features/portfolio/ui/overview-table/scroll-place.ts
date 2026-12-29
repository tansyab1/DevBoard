/** Smaller differences come from rounding. */
export const SMALLEST_MOVE = 0.5;

/** The bars above the list, with the 8 px that the page keeps free below them (app/shell.css). */
export function heightOfBars(): number {
  return parseFloat(getComputedStyle(document.documentElement).scrollPaddingTop) || 0;
}
