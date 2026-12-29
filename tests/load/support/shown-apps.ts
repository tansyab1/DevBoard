import { chromium, expect } from "@playwright/test";
import { withSteadyNavigation } from "@/tests/e2e/support/navigation";

/** The phone of Lighthouse is this wide, and the wide layout begins at the other one. */
const PHONE = { width: 412, height: 823 };
const WIDE = { width: 1440, height: 900 };
/** The rows that fit into the wide window, also when they are high. */
const FEWEST_ROWS = 5;
const PATIENCE = { timeout: 30_000 };

/**
 * Opens the overview as Lighthouse will and fails unless it shows this many apps. An empty page gets full
 * marks, whatever the real one costs.
 *
 * The number shows at every width. The rows are asked for in the wide layout: on a phone the list shows as
 * cards, which are T-075. With them this must also look for the cards.
 */
export async function expectApps(url: string, count: number): Promise<void> {
  const browser = await chromium.launch({
    args: ["--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE localhost"],
  });
  try {
    const page = withSteadyNavigation(
      await browser.newPage({ ignoreHTTPSErrors: true, viewport: PHONE }),
    );
    await page.goto(url);
    const main = page.getByRole("main");
    await expect(main.getByText(`${count} apps`, { exact: true })).toBeVisible(PATIENCE);
    await page.setViewportSize(WIDE);
    // The header is a row too. A long list has only the rows near the window in the page.
    await expect(main.getByRole("table")).toHaveAttribute(
      "aria-rowcount",
      `${count + 1}`,
      PATIENCE,
    );
    await expect(main.locator("tr[data-app]").nth(FEWEST_ROWS - 1)).toBeVisible(PATIENCE);
  } finally {
    await browser.close();
  }
}
