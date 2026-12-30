import { removeApps, storeApps } from "@/tests/e2e/support/apps";
import { expect, test } from "@/tests/e2e/support/test";
import { setTheme, THEMES } from "@/tests/e2e/support/theme";
import { expectNoAxeViolations } from "./support/axe";

test.use({ app: "signed-in" });
test.afterEach(({ stack }) => removeApps(stack));

test("the command palette: no axe finding with results, without results, and without the search", async ({
  page,
  stack,
}) => {
  await storeApps(stack, 60);
  for (const width of [320, 1440]) {
    await page.setViewportSize({ width, height: 900 });
    await page.goto("/", { waitUntil: "networkidle" });
    for (const theme of THEMES) {
      await setTheme(page, theme);
      // The button in the top bar.
      await expectNoAxeViolations(page);
      await page.getByRole("button", { name: "Search apps and actions" }).click();
      const field = page.getByRole("combobox", { name: "Search apps and actions" });
      await expect(field).toBeFocused();
      await expect(page.getByRole("group", { name: "Apps" })).toBeVisible();
      await expectNoAxeViolations(page);
      await field.fill("app-1");
      await expect(page.getByRole("status").filter({ hasText: /^\d+ results$/ })).toBeAttached();
      await expectNoAxeViolations(page);
      await field.fill("xyzzy");
      await expect(page.getByText('No results for "xyzzy".')).toBeVisible();
      await expect(page.getByRole("status").filter({ hasText: /^No results$/ })).toBeAttached();
      await expectNoAxeViolations(page);
      await page.keyboard.press("Escape");
    }
  }

  await page.goto("/settings/appearance", { waitUntil: "networkidle" });
  await page.route("**/_next/static/**/*.js*", (route) => route.abort());
  await page.keyboard.press("Control+k");
  await expect(page.getByText("App search unavailable")).toBeVisible();
  for (const theme of THEMES) {
    await setTheme(page, theme);
    await expectNoAxeViolations(page);
  }
});
