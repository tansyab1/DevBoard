import type { Page } from "@playwright/test";

/** The widths of NR-019. */
export const WIDTHS = [320, 375, 768, 1024, 1440, 1920] as const;
const HEIGHT = 900;

/** Fails when the page can be scrolled sideways at one of the widths of NR-019. */
export async function expectNoOverflow(page: Page): Promise<void> {
  const problems: string[] = [];
  for (const width of WIDTHS) {
    await page.setViewportSize({ width, height: HEIGHT });
    const { content, visible } = await page.evaluate(() => ({
      content: document.documentElement.scrollWidth,
      visible: document.documentElement.clientWidth,
    }));
    if (content > visible)
      problems.push(`  at ${width} px the page is ${content - visible} px wider`);
  }
  if (problems.length > 0) throw new Error(`The page overflows:\n${problems.join("\n")}`);
}
