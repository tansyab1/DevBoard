import { expect, type Page } from "@playwright/test";

/** No visible text runs past its alert, and no sign for another site stands alone in a line. */
export async function expectTextInside(page: Page) {
  const problems = await page.evaluate(() => {
    /** The lines of the visible text. The text of `sr-only` is wider than its box of one pixel. */
    const linesIn = (element: Element) => {
      const lines: DOMRect[] = [];
      const words = document.createTreeWalker(element, NodeFilter.SHOW_TEXT);
      while (words.nextNode()) {
        const { currentNode } = words;
        if (!currentNode.textContent?.trim()) continue;
        if (currentNode.parentElement?.closest(".sr-only")) continue;
        const range = document.createRange();
        range.selectNodeContents(currentNode);
        lines.push(...range.getClientRects());
      }
      return lines;
    };
    const outside = [...document.querySelectorAll("[data-slot=alert]")].filter((alert) => {
      const { right } = alert.getBoundingClientRect();
      return linesIn(alert).some((line) => line.right > right);
    });
    const alone = [...document.querySelectorAll("a[target=_blank]")].filter((link) => {
      const sign = link.querySelector("svg")?.getBoundingClientRect();
      return (
        sign && !linesIn(link).some((line) => line.top < sign.bottom && line.bottom > sign.top)
      );
    });
    return {
      outside: outside.map((it) => it.textContent),
      alone: alone.map((it) => it.textContent),
    };
  });
  expect(problems).toEqual({ outside: [], alone: [] });
}
