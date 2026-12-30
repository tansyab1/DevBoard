import type { Page } from "@playwright/test";
import { answerVisits, changeApp, removeApps, storeApps } from "./support/apps";
import { holdCommunity, storeCommunity } from "./support/community";
import { expect, test } from "./support/test";

test.use({ app: "signed-in" });
test.beforeEach(async ({ page }) => {
  await answerVisits(page);
  await page.route("https://avatars.githubusercontent.com/**", (route) => route.abort());
  await page.addInitScript(() => {
    const shifts: number[] = ((window as unknown as { shifts: number[] }).shifts = []);
    new PerformanceObserver((list) => {
      for (const entry of list.getEntries())
        shifts.push((entry as PerformanceEntry & { value: number }).value);
    }).observe({ type: "layout-shift", buffered: true });
  });
});
test.afterEach(({ stack }) => removeApps(stack));

/** The limit of NR-002. */
const MOST_SHIFT = 0.1;
/** A line may be a little higher than its bar. */
const TOLERANCE = 8;
/** The first list, whose titles are as long as most. */
const LIST = 3;
const LIST_TOLERANCE = 0.1;
const panel = (page: Page) => page.getByRole("tabpanel", { name: "Community" });

/** Top, left and height of the parts, from the top of the panel, in the order of the page. */
const placesOf = (page: Page, selector: string) =>
  panel(page).evaluate((shown, parts) => {
    const start = shown.getBoundingClientRect();
    return [...shown.querySelectorAll(parts)].map((part) => {
      const { x, y, height } = part.getBoundingClientRect();
      return { x: x - start.x, y: y - start.y, height };
    });
  }, selector);

for (const width of [320, 768, 1440]) {
  test(`the placeholder of the tab stands where its page will, at ${width} px`, async ({
    page,
    stack,
    browserName,
  }) => {
    test.skip(browserName !== "chromium", "Only Chromium measures layout shifts.");
    await storeApps(stack, 4);
    await storeCommunity(stack, 4);
    await page.setViewportSize({ width, height: 900 });
    const release = await holdCommunity(stack);
    let before: Awaited<ReturnType<typeof placesOf>>;
    try {
      await page.goto("/apps/octo-labs/app-4/community", { waitUntil: "commit" });
      await expect(page.getByRole("heading", { level: 1, name: "app-4" })).toBeVisible();
      await expect(panel(page).locator("[data-slot=skeleton]").first()).toBeVisible();
      before = await placesOf(page, "[data-placeholder]");
    } finally {
      await release();
    }
    await expect(panel(page).getByRole("list")).toHaveCount(3);
    const after = await placesOf(page, "h2, dl, h3, ul, ol");

    expect(before).toHaveLength(after.length);
    // The titles of the items decide how high the lists are, so what stands under one can differ more.
    const isFixed = (index: number) => index < (width < 1024 ? 4 : 6);
    const moved = after.filter((place, index) => {
      const { x, y } = before[index] ?? { x: Number.NaN, y: Number.NaN };
      return isFixed(index) && !(Math.abs(place.x - x) <= 1 && Math.abs(place.y - y) <= TOLERANCE);
    });
    expect({ moved, before, after }).toMatchObject({ moved: [] });
    const share = (before[LIST]?.height ?? 0) / (after[LIST]?.height ?? 0);
    expect(Math.abs(share - 1), `${share} of the height`).toBeLessThan(LIST_TOLERANCE);
    const shifts = await page.evaluate(() => (window as unknown as { shifts: number[] }).shifts);
    expect(shifts.reduce((sum, value) => sum + value, 0)).toBeLessThan(MOST_SHIFT);
  });
}

test("an app without items moves nothing far either", async ({ page, stack, browserName }) => {
  test.skip(browserName !== "chromium", "Only Chromium measures layout shifts.");
  await storeApps(stack, 4);
  await changeApp(stack, 4, "open_issues = 0, contributors = 0");
  const release = await holdCommunity(stack);
  try {
    await page.goto("/apps/octo-labs/app-4/community", { waitUntil: "commit" });
    await expect(panel(page).locator("[data-slot=skeleton]").first()).toBeVisible();
  } finally {
    await release();
  }
  await expect(panel(page).getByText("No contributors yet.")).toBeVisible();
  const shifts = await page.evaluate(() => (window as unknown as { shifts: number[] }).shifts);
  expect(shifts.reduce((sum, value) => sum + value, 0)).toBeLessThan(MOST_SHIFT);
});
