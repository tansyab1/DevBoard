import type { JSHandle, Page } from "@playwright/test";

/** S2 with 120 apps has fewer than 1,000 stops. More means that the focus never comes back. */
const MOST_STOPS = 2_000;
/** Between two rounds the focus may rest on the page itself, or on the browser's own controls. */
const MOST_EMPTY_PRESSES = 3;

type Key = "Tab" | "Shift+Tab";

interface Stop {
  /** "none" when nothing in the page has the focus, and "seen" when a round is complete. */
  readonly kind: "none" | "seen" | "new";
  readonly name: string;
  readonly problem: string | null;
}

/**
 * Goes through the page with Tab and then with Shift+Tab, one full round each, and fails when any part of a
 * focused element or its outline is under a sticky or fixed element or beyond the edge of the viewport
 * (WCAG 2.4.11, accessibility.md §2). Returns the number of stops each way: compare it with what the page
 * must have, so that a page that lost its links does not pass.
 */
export async function expectFocusNeverCovered(
  page: Page,
): Promise<{ readonly forward: number; readonly backward: number }> {
  const forward = await goRound(page, "Tab");
  const backward = await goRound(page, "Shift+Tab");
  const problems = [...forward.problems, ...backward.problems];
  if (problems.length > 0) {
    throw new Error(`${problems.length} covered focus stops:\n${problems.join("\n")}`);
  }
  return { forward: forward.stops, backward: backward.stops };
}

async function goRound(page: Page, key: Key): Promise<{ stops: number; problems: string[] }> {
  const seen = await page.evaluateHandle(() => new WeakSet<Element>());
  const problems: string[] = [];
  let stops = 0;
  let emptyPresses = 0;
  while (emptyPresses < MOST_EMPTY_PRESSES) {
    await page.keyboard.press(key);
    const stop = await lookAtFocus(page, seen);
    if (stop.kind === "seen") break;
    if (stop.kind === "none") {
      emptyPresses += 1;
      continue;
    }
    stops += 1;
    if (stop.problem !== null) problems.push(`  ${key}: ${stop.name} ${stop.problem}`);
    if (stops > MOST_STOPS) throw new Error(`${key} did not come back after ${MOST_STOPS} stops`);
  }
  await seen.dispose();
  if (stops === 0) throw new Error(`${key} found no focus stop on ${new URL(page.url()).pathname}`);
  return { stops, problems };
}

/** Runs in the page, so it uses nothing from outside its own body. */
function lookAtFocus(page: Page, handle: JSHandle<WeakSet<Element>>): Promise<Stop> {
  return page.evaluate(async (seen): Promise<Stop> => {
    /** Distance of the points that are looked at. A line of a bar or a toast is higher than that. */
    const STEP = { x: 16, y: 6 };
    /** Half a device pixel, for positions that are not whole. */
    const TOLERANCE = 0.5;

    // The page scrolls to the focus, and a virtual list then draws its new rows.
    for (let frame = 0; frame < 2; frame += 1) {
      await new Promise((resolve) => requestAnimationFrame(resolve));
    }
    const focused = document.activeElement;
    if (!focused || focused === document.body || focused === document.documentElement) {
      return { kind: "none", name: "", problem: null };
    }
    if (seen.has(focused)) return { kind: "seen", name: "", problem: null };
    seen.add(focused);

    const describe = (element: Element) => {
      const label = element.getAttribute("aria-label") ?? element.textContent.trim();
      const text = label.replace(/\s+/g, " ").slice(0, 60);
      return `<${element.localName}>${text === "" ? "" : ` "${text}"`}`;
    };
    const name = describe(focused);

    const isPainted = (element: Element) => {
      const { backgroundColor, backgroundImage, visibility, opacity } = getComputedStyle(element);
      if (visibility !== "visible" || opacity === "0") return false;
      const isClear = /^(transparent|rgba\(.*, 0\)|.*\/ 0\))$/.test(backgroundColor);
      const isPicture = ["img", "svg", "canvas", "video"].includes(element.localName);
      return !isClear || backgroundImage !== "none" || isPicture;
    };
    /** The sticky or fixed element that holds this one and not the focus: a bar, a toast, a panel. */
    const barOf = (element: Element): Element | null => {
      let current: Element | null = element;
      while (current && !current.contains(focused)) {
        if (["sticky", "fixed"].includes(getComputedStyle(current).position)) return current;
        current = current.parentElement;
      }
      return null;
    };

    const style = getComputedStyle(focused);
    const outline =
      style.outlineStyle === "none"
        ? 0
        : Math.max(0, parseFloat(style.outlineWidth) + parseFloat(style.outlineOffset));
    // A link that breaks has one box per line.
    const boxes = [...focused.getClientRects()].filter(({ width, height }) => width && height);
    if (boxes.length === 0) return { kind: "new", name, problem: "has no size" };

    const { clientWidth, clientHeight } = document.documentElement;
    /** Whether a side is cut off. A box larger than the window cannot fit, so it only has to be in it. */
    const isBeyond = (start: number, end: number, size: number) =>
      end - start > size ? end <= 0 || start >= size : start < -TOLERANCE || end > size + TOLERANCE;
    /** Points from edge to edge, inside the window. */
    const points = (start: number, end: number, size: number, step: number) => {
      const first = Math.max(start, 0) + TOLERANCE;
      const last = Math.min(end, size) - TOLERANCE;
      const count = Math.max(1, Math.ceil((last - first) / step));
      return Array.from(
        { length: count + 1 },
        (_, index) => first + ((last - first) * index) / count,
      );
    };
    const coverAt = (x: number, y: number): Element | undefined => {
      const stack = document.elementsFromPoint(x, y);
      const own = stack.findIndex(
        (element) => element.contains(focused) || focused.contains(element),
      );
      return stack
        .slice(0, own < 0 ? undefined : own)
        .find((element) => barOf(element) !== null && isPainted(element));
    };

    // `elementsFromPoint` leaves out what lets presses through, such as the list around toasts. A sheet
    // that a script makes is allowed under a strict policy, unlike a <style> element.
    const sheet = new CSSStyleSheet();
    sheet.replaceSync("*, ::before, ::after { pointer-events: auto !important }");
    const sheets = document.adoptedStyleSheets;
    document.adoptedStyleSheets = [...sheets, sheet];
    try {
      for (const box of boxes) {
        const [left, right] = [box.left - outline, box.right + outline];
        const [top, bottom] = [box.top - outline, box.bottom + outline];
        if (isBeyond(left, right, clientWidth) || isBeyond(top, bottom, clientHeight)) {
          return { kind: "new", name, problem: "is beyond the edge of the viewport" };
        }
        const columns = points(left, right, clientWidth, STEP.x);
        const cover = points(top, bottom, clientHeight, STEP.y)
          .flatMap((y) => columns.map((x) => [x, y] as const))
          .map(([x, y]) => coverAt(x, y))
          .find((element) => element !== undefined);
        if (!cover) continue;
        const bar = barOf(cover);
        const place = bar && bar !== cover ? ` in ${describe(bar)}` : "";
        return { kind: "new", name, problem: `is under ${describe(cover)}${place}` };
      }
    } finally {
      document.adoptedStyleSheets = sheets;
    }
    return { kind: "new", name, problem: null };
  }, handle);
}
