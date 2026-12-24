import type { Page } from "@playwright/test";
import { test as base } from "@/tests/e2e/support/test";
import { setTheme, type Theme } from "@/tests/e2e/support/theme";

export { expect } from "@playwright/test";
export { THEMES } from "@/tests/e2e/support/theme";

/** The widths of NR-025. */
export const VISUAL_WIDTHS = [320, 768, 1024, 1440] as const;
const HEIGHT = 900;

/**
 * The time of every picture. Pass it to `github.loadScenario(name, FIXED_TIME)` too. It is the clock of the
 * browser only: DevBoard's servers keep the real one, because a sign-in needs it. Mask a time that `web`
 * writes from its own clock.
 */
export const FIXED_TIME = "2026-12-24T05:00:00.000Z";

/** Every page has the fixed time from its start. */
export const test = base.extend({
  page: async ({ page }, provide) => {
    await page.clock.setFixedTime(FIXED_TIME);
    await provide(page);
  },
});

/** Sets the size and the theme of the open page, and waits until it has its fonts and pictures. */
export async function preparePage(
  page: Page,
  { width, theme }: { readonly width: (typeof VISUAL_WIDTHS)[number]; readonly theme: Theme },
): Promise<void> {
  await page.setViewportSize({ width, height: HEIGHT });
  await setTheme(page, theme);
  const missing = await page.evaluate(async () => {
    const fonts = await document.fonts.ready;
    await Promise.all([...document.images].map((image) => image.decode().catch(() => {})));
    return [...fonts].filter(({ status }) => status === "error").map(({ family }) => family);
  });
  if (missing.length > 0) throw new Error(`These fonts did not load: ${missing.join(", ")}`);
}
