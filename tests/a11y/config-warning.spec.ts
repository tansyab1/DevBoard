import { removeApps, storeApps, storeConfigMistake } from "@/tests/e2e/support/apps";
import { expect, test } from "@/tests/e2e/support/test";
import { setTheme, THEMES } from "@/tests/e2e/support/theme";
import { expectNoAxeViolations } from "./support/axe";

test.use({ app: "signed-in" });
test.afterEach(({ stack }) => removeApps(stack));

for (const width of [320, 1440]) {
  test(`the warning about .devboard.yml: no axe finding at ${width} px in both themes`, async ({
    page,
    stack,
  }) => {
    await storeApps(stack, 5);
    await storeConfigMistake(stack, 5, { code: "unknown_key", line: 4, key: "stauts" });
    await page.setViewportSize({ width, height: 900 });
    await page.goto("/apps/octo-labs/app-5");
    await expect(page.getByText(/unknown key `stauts`/)).toBeVisible();
    for (const theme of THEMES) {
      await setTheme(page, theme);
      await expectNoAxeViolations(page);
    }
  });
}
