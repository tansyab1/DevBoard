import type { Page } from "@playwright/test";
import { INBOX_SKELETON_HEIGHT } from "@/components/devboard/inbox-item-skeleton";
import { expect, test } from "@/tests/e2e/support/test";
import { type Seed, withSeededPage } from "@/tests/e2e/support/seeded-page";
import { setTheme, THEMES } from "@/tests/e2e/support/theme";
import { expectNoOverflow } from "@/tests/e2e/support/widths";
import { INBOX_STATES, INBOX_TIME, STANDARD_INBOX } from "@/tests/fixtures/inbox-items";
import { expectNoAxeViolations } from "./support/axe";
import { expectFocusNeverCovered } from "./support/focus-cover";
import { buildInboxPage } from "./support/inbox-page";

/** R-028, "Skeletons have the height of real items". */
const WIDTHS = [320, 767, 768, 1024, 1440] as const;
const WIDE_FROM = 768;
const ALLOWED_DIFFERENCE = 16;
const SKELETONS = 8;
const VIEWPORT_HEIGHT = 900;
/** Title, "Open on GitHub", and Dismiss or Restore. */
const STOPS_PER_ITEM = 3;
const STATES = Object.keys(INBOX_STATES).length;

let seed: Seed;
test.beforeAll(async () => {
  seed = await buildInboxPage();
});
test.beforeEach(({ page }) => page.clock.setFixedTime(INBOX_TIME));

type View = "standard" | "states" | "loading";

async function withInbox(page: Page, view: View, look: () => Promise<void>): Promise<void> {
  await withSeededPage(seed, async (url) => {
    const errors: string[] = [];
    page.on("pageerror", (error) => errors.push(error.stack ?? error.message));
    await page.goto(`${url}#${view}`);
    await expect
      .poll(async () => errors.length > 0 || (await page.locator("li").count()) > 0)
      .toBe(true);
    expect(errors).toEqual([]);
    const missing = await page.evaluate(async () => {
      const fonts = await document.fonts.ready;
      return [...fonts].filter(({ status }) => status === "error").map(({ family }) => family);
    });
    expect(missing).toEqual([]);
    expect(await page.evaluate(() => document.fonts.check('14px "Inter Variable"'))).toBe(true);
    await look();
  });
}

const rowHeights = (page: Page) =>
  page
    .locator("li")
    .evaluateAll((rows) =>
      rows.map((row) => row.getBoundingClientRect().height).sort((a, b) => a - b),
    );
const median = (sorted: readonly number[]) =>
  ((sorted[Math.floor((sorted.length - 1) / 2)] ?? NaN) +
    (sorted[Math.ceil((sorted.length - 1) / 2)] ?? NaN)) /
  2;

test("the median height is within 16 px of the skeleton at 320, 767, 768, 1024 and 1440", async ({
  page,
}) => {
  await withInbox(page, "standard", async () => {
    for (const width of WIDTHS) {
      await page.setViewportSize({ width, height: VIEWPORT_HEIGHT });
      const heights = await rowHeights(page);
      const middle = median(heights);
      const { px } = INBOX_SKELETON_HEIGHT[width < WIDE_FROM ? "narrow" : "wide"];
      const measured = `${width} px wide: median ${middle}, from ${heights[0]} to ${heights.at(-1)}, skeleton ${px}`;
      test.info().annotations.push({ type: "height", description: measured });

      expect(heights).toHaveLength(STANDARD_INBOX.length);
      expect.soft(Math.abs(middle - px), measured).toBeLessThanOrEqual(ALLOWED_DIFFERENCE);
    }
  });
});

test("8 skeletons have the height of the constant while the region is busy", async ({ page }) => {
  await withInbox(page, "loading", async () => {
    await expect(page.locator('main[aria-busy="true"]')).toBeVisible();
    for (const width of WIDTHS) {
      await page.setViewportSize({ width, height: VIEWPORT_HEIGHT });
      const { px } = INBOX_SKELETON_HEIGHT[width < WIDE_FROM ? "narrow" : "wide"];
      expect(await rowHeights(page), `${width} px wide`).toEqual(Array(SKELETONS).fill(px));
      const cut = await page
        .locator("li")
        .evaluateAll((rows) => rows.filter((row) => row.scrollHeight > row.clientHeight).length);
      expect(cut, `${width} px wide`).toBe(0);
    }
    for (const theme of THEMES) {
      await setTheme(page, theme);
      await expectNoAxeViolations(page);
    }
  });
});

/** Texts that are cut off, and elements that reach out of their row. */
const problemsOfRows = (page: Page) =>
  page.locator("li").evaluateAll((rows) =>
    rows.flatMap((row) => {
      const frame = row.getBoundingClientRect();
      return [...row.querySelectorAll<HTMLElement>("*")]
        .filter((element) => !element.closest(".sr-only") && element.getClientRects().length > 0)
        .flatMap((element) => {
          const { left, right, top, bottom } = element.getBoundingClientRect();
          const isOut =
            left < frame.left - 0.5 ||
            right > frame.right + 0.5 ||
            top < frame.top - 0.5 ||
            bottom > frame.bottom + 0.5;
          const isCut =
            element instanceof HTMLElement &&
            getComputedStyle(element).overflow !== "visible" &&
            element.scrollWidth > element.clientWidth;
          const isTitle = element.closest("[data-slot=inbox-item-title]") !== null;
          const text = element.textContent.slice(0, 40);
          return isOut || (isCut && !isTitle) ? [`<${element.localName}> ${text}`] : [];
        });
    }),
  );

test("long content grows the item: nothing is cut except the title, and nothing overflows", async ({
  page,
}) => {
  await withInbox(page, "states", async () => {
    await expectNoOverflow(page);
    for (const width of WIDTHS) {
      await page.setViewportSize({ width, height: VIEWPORT_HEIGHT });
      expect(await problemsOfRows(page), `${width} px wide`).toEqual([]);
    }
    // 200% text (WCAG 1.4.4): every size of the interface is relative to this one.
    await page.evaluate(() => (document.documentElement.style.fontSize = "200%"));
    await expectNoOverflow(page);
    for (const width of WIDTHS) {
      await page.setViewportSize({ width, height: VIEWPORT_HEIGHT });
      expect(await problemsOfRows(page), `${width} px wide, 200% text`).toEqual([]);
    }
  });
});

test("the start of a long title is visible in both directions", async ({ page }) => {
  await withInbox(page, "states", async () => {
    await page.setViewportSize({ width: 320, height: VIEWPORT_HEIGHT });
    for (const { title } of [INBOX_STATES.longest, INBOX_STATES.longRightToLeft]) {
      const [first, box] = await page.getByText(title, { exact: true }).evaluate((element) => {
        const range = document.createRange();
        const text = element.firstChild;
        if (!text) throw new Error("no text");
        range.setStart(text, 0);
        range.setEnd(text, 1);
        const edges = ({ left, right }: DOMRect) => ({ left, right });
        return [
          edges(range.getBoundingClientRect()),
          edges(element.getBoundingClientRect()),
        ] as const;
      });
      expect(first.left).toBeGreaterThanOrEqual(box.left - 1);
      expect(first.right).toBeLessThanOrEqual(box.right + 1);
    }
  });
});

test("targets are 44 px below 768 px, and at least 24 px everywhere", async ({ page }) => {
  await withInbox(page, "states", async () => {
    for (const width of WIDTHS) {
      await page.setViewportSize({ width, height: VIEWPORT_HEIGHT });
      const sizes = await page.locator("li").evaluateAll((rows) =>
        rows.flatMap((row) => {
          const size = (element: Element) => {
            const box = element.getBoundingClientRect();
            return Math.min(box.width, box.height);
          };
          const [title, ...buttons] = [...row.querySelectorAll("a, button")].map(size);
          return [{ title: title ?? 0, button: Math.min(...buttons) }];
        }),
      );
      expect(sizes).toHaveLength(STATES);
      for (const { title, button } of sizes) {
        expect(title).toBeGreaterThanOrEqual(24);
        expect(button).toBeGreaterThanOrEqual(width < WIDE_FROM ? 44 : 24);
      }
    }
  });
});

test("axe finds nothing and no focus stop is covered, in both themes", async ({ page }) => {
  // Four rounds with real key presses take most of a minute on a busy machine.
  test.slow();
  await withInbox(page, "states", async () => {
    for (const width of [320, 1024]) {
      await page.setViewportSize({ width, height: VIEWPORT_HEIGHT });
      for (const theme of THEMES) {
        await setTheme(page, theme);
        await expectNoAxeViolations(page);
        expect(await expectFocusNeverCovered(page), `${width} px wide, ${theme}`).toEqual({
          forward: STATES * STOPS_PER_ITEM,
          backward: STATES * STOPS_PER_ITEM,
        });
      }
    }
  });
});

test("axe looks at the page only after a tooltip that is closing has gone", async ({ page }) => {
  await withInbox(page, "states", async () => {
    await page.setViewportSize({ width: 320, height: VIEWPORT_HEIGHT });
    await setTheme(page, "dark");
    const tooltip = page.locator("[data-slot=tooltip-content]");
    // Scrolls first and then moves the focus, because a scroll closes the tooltip.
    const button = page.getByRole("button").last();
    await button.scrollIntoViewIfNeeded();
    await expect(button).toBeInViewport({ ratio: 1 });
    await button.evaluate((element) => element.focus({ preventScroll: true }));
    await expect(tooltip).toHaveAttribute("data-state", /open/);

    // As when the focus goes round the page. The fade is held back, so that axe meets it on every machine.
    await page.evaluate(() => {
      window.addEventListener("animationstart", () => {
        for (const animation of document.getAnimations()) {
          const { duration } = animation.effect?.getComputedTiming() ?? {};
          animation.currentTime = Number(duration) * 0.75;
          animation.playbackRate = 0.01;
        }
      });
      window.scrollBy(0, -200);
    });
    await expect(tooltip).toHaveAttribute("data-state", "closed");
    await expectNoAxeViolations(page);
    await expect(tooltip).toHaveCount(0);
  });
});

test("the late waiting time and the focus stay visible in forced colours", async ({ page }) => {
  await page.emulateMedia({ forcedColors: "active" });
  await withInbox(page, "states", async () => {
    const late = page.locator("li").filter({ hasText: INBOX_STATES.overThreshold.title });
    await expect(late.locator(".lucide-hourglass")).toBeVisible();
    const title = late.getByRole("link").first();
    await page.keyboard.press("Tab");
    await title.focus();
    await expect(title).toHaveCSS("outline-style", "solid");
    await expect(title).toHaveCSS("outline-width", "2px");
  });
});
