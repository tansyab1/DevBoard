import type { Page } from "@playwright/test";
import { answerVisits } from "./support/apps";
import { commentOn, removeInbox, storeInbox } from "./support/inbox";
import { expect, test } from "./support/test";
import { setTheme, THEMES } from "./support/theme";
import { expectNoOverflow } from "./support/widths";
import { expectNoAxeViolations } from "@/tests/a11y/support/axe";

/* R-029 with the real API and database. */

test.use({ app: "signed-in" });
test.beforeEach(({ page }) => answerVisits(page));
test.afterEach(({ stack }) => removeInbox(stack));

const DISMISSAL = /\/api\/v1\/inbox-items\/[^/]+\/dismissal$/;
const row = (page: Page, number: number) =>
  page.locator("[data-item]").filter({ hasText: `Item ${number} that` });
const rows = (page: Page) => page.locator("[data-item]");
const title = (page: Page, number: number) =>
  page.getByRole("link", { name: `Item ${number} that` });
const count = (page: Page, text: string) =>
  page.getByRole("main").getByText(text, { exact: true }).first();
const dismiss = (page: Page, number: number) =>
  row(page, number).getByRole("button", { name: /^Dismiss / });
const showDismissed = (page: Page) => page.getByRole("switch", { name: "Show dismissed" });

test("with the keyboard: dismiss, Undo by Alt T, and Restore without a time limit", async ({
  page,
  stack,
}) => {
  await storeInbox(stack, 12);
  await page.goto("/inbox");
  await expect(rows(page)).toHaveCount(12);
  await dismiss(page, 7).focus();
  await page.keyboard.press("Enter");
  await expect(row(page, 7)).toHaveCount(0);
  await expect(title(page, 8)).toBeFocused();
  await expect(count(page, "11 items")).toBeVisible();
  await expect(page.getByRole("link", { name: "11 items waiting" })).toBeVisible();
  await expect(page.getByText("Dismissed until there's new activity.")).toBeVisible();

  await page.keyboard.press("Alt+t");
  const undo = page.getByRole("button", { name: "Undo" });
  for (let step = 0; step < 3; step += 1) {
    if (await undo.evaluate((button) => button === document.activeElement)) break;
    await page.keyboard.press("Tab");
  }
  await expect(undo).toBeFocused();
  await page.keyboard.press("Enter");
  await expect(row(page, 7)).toHaveCount(1);
  await expect(count(page, "12 items")).toBeVisible();

  const stored = page.waitForResponse(DISMISSAL);
  await dismiss(page, 12).click();
  expect((await stored).status()).toBe(204);
  await expect(title(page, 11)).toBeFocused();
  await page.reload();
  await expect(count(page, "11 items")).toBeVisible();
  await expect(row(page, 12)).toHaveCount(0);

  await showDismissed(page).focus();
  await page.keyboard.press("Space");
  await expect(row(page, 12).getByText("Dismissed", { exact: true })).toBeVisible();
  await expect(count(page, "11 items")).toBeVisible();
  await row(page, 12)
    .getByRole("button", { name: /^Restore / })
    .press("Enter");
  await expect(count(page, "12 items")).toBeVisible();
  await expect(dismiss(page, 12)).toBeFocused();
});

test("new activity brings the item back", async ({ page, stack }) => {
  await storeInbox(stack, 12);
  await page.goto("/inbox");
  const stored = page.waitForResponse(DISMISSAL);
  await dismiss(page, 7).click();
  await stored;
  await commentOn(stack, 7);
  await page.reload();
  await expect(row(page, 7)).toHaveCount(1);
  await expect(count(page, "12 items")).toBeVisible();
});

test("a request that fails brings the item back, and Retry dismisses it", async ({
  page,
  stack,
}) => {
  await storeInbox(stack, 12);
  await page.goto("/inbox");
  await page.route(DISMISSAL, (route) => route.abort());
  await dismiss(page, 7).click();
  await expect(page.getByText("Couldn't dismiss the item.")).toBeVisible();
  await expect(row(page, 7)).toHaveCount(1);
  await expect(count(page, "12 items")).toBeVisible();
  await page.unroute(DISMISSAL);
  await page.getByRole("button", { name: "Retry" }).click();
  await expect(row(page, 7)).toHaveCount(0);
  await expect(count(page, "11 items")).toBeVisible();
});

test("a row in the middle of 160 leaves, and nothing above it moves", async ({ page, stack }) => {
  await storeInbox(stack, 160);
  await page.goto("/inbox");
  const loadMore = page.getByRole("button", { name: "Load more" });
  for (const first of [51, 101, 151]) {
    await loadMore.click();
    await expect(title(page, first)).toBeFocused();
  }
  await title(page, 140).scrollIntoViewIfNeeded();
  await page.waitForTimeout(300);
  const placeOf = async (number: number) =>
    Math.round((await row(page, number).boundingBox())?.y ?? NaN);
  const before = await placeOf(139);
  await dismiss(page, 140).click();
  await expect(row(page, 140)).toHaveCount(0);
  await expect(title(page, 141)).toBeFocused();
  expect(await placeOf(139)).toBe(before);
});

test("no axe finding and no overflow with a dismissed item and the message", async ({
  page,
  stack,
}) => {
  await storeInbox(stack, 12);
  for (const width of [320, 1440]) {
    await page.setViewportSize({ width, height: 900 });
    for (const theme of THEMES) {
      await page.goto("/inbox?dismissed=true");
      await setTheme(page, theme);
      await dismiss(page, 7).click();
      await expect(row(page, 7).getByText("Dismissed", { exact: true })).toBeVisible();
      await expect(page.getByRole("button", { name: "Undo" })).toBeVisible();
      await expectNoAxeViolations(page);
      await expectNoOverflow(page);
      const stored = page.waitForResponse(DISMISSAL);
      await page.getByRole("button", { name: "Undo" }).click();
      await stored;
    }
  }
});
