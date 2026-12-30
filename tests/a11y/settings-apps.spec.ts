import { answerVisits, changeApp, makeLong, removeApps, storeApps } from "@/tests/e2e/support/apps";
import { setTheme, THEMES } from "@/tests/e2e/support/theme";
import { expect, test } from "@/tests/e2e/support/test";
import { expectNoOverflow } from "@/tests/e2e/support/widths";
import { expectNoAxeViolations } from "./support/axe";

test.use({ app: "signed-in" });
test.beforeEach(({ page }) => answerVisits(page));
test.afterEach(({ stack }) => removeApps(stack));

/** accessibility.md §2. */
const TOUCH_TARGET = 44;
const HIDDEN = "visibility = 'hidden', hidden_at = '2026-12-03 06:00Z'";

test("both lists, a purged row and the dialog: no axe finding, no overflow, 44 px", async ({
  page,
  stack,
}) => {
  test.slow();
  await storeApps(stack, 25);
  await makeLong(stack, 3);
  for (const number of [1, 2, 3]) await changeApp(stack, number, HIDDEN);
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto("/settings/apps");
  await page.getByRole("button", { name: "Purge data for octo-labs/app-1…" }).click();
  const dialog = page.getByRole("alertdialog");
  await dialog.getByRole("button", { name: "Purge data" }).press("Enter");
  await expect(page.getByText("Purged repository · ID 900001")).toBeVisible();

  for (const width of [320, 1440]) {
    await page.setViewportSize({ width, height: 900 });
    for (const theme of THEMES) {
      await setTheme(page, theme);
      await expectNoAxeViolations(page);
      await page.getByRole("button", { name: "Purge data for octo-labs/app-2…" }).click();
      await expect(dialog).toBeVisible();
      await expectNoAxeViolations(page);
      await page.keyboard.press("Escape");
      await expect(dialog).toHaveCount(0);
    }
  }
  await expectNoOverflow(page);

  await page.setViewportSize({ width: 320, height: 900 });
  await expect(page.getByRole("table")).toHaveCount(0);
  const small = await page
    .getByRole("main")
    .getByRole("listitem")
    .getByRole("button")
    .evaluateAll(
      (all, least) =>
        all
          .filter((each) => each.getBoundingClientRect().height < least)
          .map((each) => each.getAttribute("aria-label")),
      TOUCH_TARGET,
    );
  expect(small).toEqual([]);
});
