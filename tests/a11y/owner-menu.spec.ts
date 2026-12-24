import { setTheme, THEMES } from "@/tests/e2e/support/theme";
import { expect, test } from "@/tests/e2e/support/test";
import { expectNoOverflow } from "@/tests/e2e/support/widths";
import { expectNoAxeViolations } from "./support/axe";

test.use({ app: "signed-in" });

/** accessibility.md §2. */
const TOUCH_TARGET = 44;

test("the owner menu: no axe finding, keyboard, focus and target size", async ({ page }) => {
  // Without the picture the initials stay, which are text that the name of the button must cope with.
  await page.route(/avatars/, (route) => route.abort());
  await page.goto("/");
  const button = page.getByRole("button", { name: /^Account menu for @/ });
  const menu = page.getByRole("menu");
  const item = page.getByRole("menuitem", { name: "Sign out" });

  await expect(button.getByText("DO", { exact: true })).toBeVisible();

  for (const theme of THEMES) {
    await setTheme(page, theme);
    await expectNoAxeViolations(page);
    await button.focus();
    await page.keyboard.press("Enter");
    await expect(item).toBeFocused();
    await expectNoAxeViolations(page);
    for (const target of [button, item]) {
      const box = await target.boundingBox();
      expect(box?.height).toBeGreaterThanOrEqual(TOUCH_TARGET);
      expect(box?.width).toBeGreaterThanOrEqual(TOUCH_TARGET);
    }
    await page.keyboard.press("Escape");
    await expect(menu).toBeHidden();
    await expect(button).toBeFocused();
  }
});

test("the owner menu is in the top bar from 768 px, and no width overflows", async ({ page }) => {
  await page.goto("/");
  const button = page.getByRole("button", { name: /^Account menu for @/ });
  await expectNoOverflow(page);
  for (const [width, isShown] of [
    [320, false],
    [767, false],
    [768, true],
    [1440, true],
  ] as const) {
    await page.setViewportSize({ width, height: 900 });
    await expect(button).toBeVisible({ visible: isShown });
  }
  await page.setViewportSize({ width: 768, height: 400 });
  await button.click();
  await expect(page.getByRole("menuitem", { name: "Sign out" })).toBeInViewport({ ratio: 1 });
});
