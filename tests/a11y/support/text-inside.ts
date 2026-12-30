import { expect, type Page } from "@playwright/test";

/**
 * No visible text runs past its card, alert, button or link. No word breaks that has room in a line of its own,
 * and no sign for another site stands alone in a line.
 */
export async function expectTextInside(page: Page) {
  const problems = await page.evaluate(() => {
    /** The visible text nodes. The text of `sr-only` is wider than its box of one pixel. */
    const textsIn = (element: Element) => {
      const nodes: Text[] = [];
      const walker = document.createTreeWalker(element, NodeFilter.SHOW_TEXT);
      while (walker.nextNode()) {
        const node = walker.currentNode as Text;
        if (!node.parentElement?.closest(".sr-only") && node.data.trim()) nodes.push(node);
      }
      return nodes;
    };
    const rectsOf = (node: Text, start = 0, end = node.length) => {
      const range = document.createRange();
      range.setStart(node, start);
      range.setEnd(node, end);
      return [...range.getClientRects()].filter(({ width }) => width > 0);
    };
    /** The nearest element that is no part of a line. */
    const blockOf = (node: Node) => {
      let element = node.parentElement ?? document.body;
      while (getComputedStyle(element).display === "inline") {
        element = element.parentElement ?? document.body;
      }
      return element;
    };
    /** The room for a line. The padding of a button counts too, because it can be smaller. */
    const roomOf = (block: Element) => {
      const button = block.closest("[data-slot=button]");
      if (button) return button.getBoundingClientRect().width;
      const { paddingLeft, paddingRight } = getComputedStyle(block);
      const padding = Number.parseFloat(paddingLeft) + Number.parseFloat(paddingRight);
      return block.getBoundingClientRect().width - padding;
    };

    const main = document.querySelector("main") ?? document.body;
    const outside = textsIn(main).filter((node) => {
      const right = Math.max(...rectsOf(node).map((rect) => rect.right));
      let box = node.parentElement?.closest("[data-slot=card], [data-slot=alert], a, button");
      while (box) {
        if (getComputedStyle(box).display !== "inline") {
          if (right > box.getBoundingClientRect().right + 1) return true;
        }
        box = box.parentElement?.closest("[data-slot=card], [data-slot=alert], a, button");
      }
      return false;
    });

    const lines = new Map<Element, { node: Text; index: number; letter: string }[]>();
    for (const node of textsIn(main)) {
      const block = blockOf(node);
      const letters = [...node.data].map((letter, index) => ({ node, index, letter }));
      lines.set(block, [...(lines.get(block) ?? []), ...letters]);
    }
    const broken: string[] = [];
    for (const [block, letters] of lines) {
      const words: (typeof letters)[] = [[]];
      for (const each of letters) {
        if (/\s/.test(each.letter)) words.push([]);
        else words.at(-1)?.push(each);
        // A line may end after a hyphen.
        if (each.letter === "-") words.push([]);
      }
      for (const word of words) {
        const rects = word.flatMap(({ node, index }) => rectsOf(node, index, index + 1));
        const tops = new Set(rects.map(({ top }) => Math.round(top)));
        const width = rects.reduce((sum, rect) => sum + rect.width, 0);
        if (tops.size > 1 && width < roomOf(block)) {
          broken.push(word.map(({ letter }) => letter).join(""));
        }
      }
    }

    const alone = [...document.querySelectorAll("a[target=_blank]")].filter((link) => {
      const sign = link.querySelector("svg")?.getBoundingClientRect();
      const isBeside = ({ top, bottom }: DOMRect) => sign && top < sign.bottom && bottom > sign.top;
      return sign && !textsIn(link).some((node) => rectsOf(node).some(isBeside));
    });
    return {
      ...{ outside: outside.map(({ data }) => data), broken },
      alone: alone.map(({ textContent }) => textContent),
    };
  });
  expect(problems).toEqual({ outside: [], broken: [], alone: [] });
}
