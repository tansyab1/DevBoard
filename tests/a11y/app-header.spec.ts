import type { Page } from "@playwright/test";
import { changeApp, makeLong, removeApps, storeApps } from "@/tests/e2e/support/apps";
import { expect, test } from "@/tests/e2e/support/test";
import { setTheme, THEMES } from "@/tests/e2e/support/theme";
import { expectNoAxeViolations } from "./support/axe";
import { expectFocusNeverCovered } from "./support/focus-cover";

test.use({ app: "signed-in" });
test.afterEach(({ stack }) => removeApps(stack));

/** Buttons and links of the header that are smaller than this, in the page and in the menu. */
const smallTargets = (page: Page, least: number) =>
  page.evaluate(
    (least) =>
      [...document.querySelectorAll<HTMLElement>("main header :is(a, button)")]
        .filter(({ offsetWidth, offsetHeight }) => Math.min(offsetWidth, offsetHeight) < least)
        .map(({ outerHTML }) => outerHTML),
    least,
  );

for (const width of [320, 768, 1440]) {
  test(`the header of S3: no axe finding at ${width} px in both themes, also with the help and the menu open`, async ({
    page,
    stack,
  }) => {
    await storeApps(stack, 5);
    // The fifth is in the sync error state.
    await changeApp(
      stack,
      5,
      "stars = 12, forks = 1, licence = 'MIT', topics = '{hiking,offline}'",
    );
    await page.setViewportSize({ width, height: 900 });
    await page.goto("/apps/octo-labs/app-5");
    await expect(page.getByText("Last sync failed: GitHub returned an error.")).toBeVisible();

    for (const theme of THEMES) {
      await setTheme(page, theme);
      await expectNoAxeViolations(page);
      await page.getByRole("button", { name: "How status is derived" }).click();
      await expect(page.getByRole("dialog", { name: "How status is derived" })).toBeVisible();
      await expectNoAxeViolations(page);
      await page.keyboard.press("Escape");
      await expect(page.getByRole("button", { name: "How status is derived" })).toBeFocused();
      await page.getByRole("button", { name: /^Actions for/ }).click();
      await expect(page.getByRole("menu")).toBeVisible();
      await expectNoAxeViolations(page);
      await page.keyboard.press("Escape");
    }
    // accessibility.md §2: 44 px below 768 px, and never under 24 px.
    expect(await smallTargets(page, width < 768 ? 44 : 24)).toEqual([]);
  });
}

test("the header of S3: the bars never cover the focus, also with the longest texts", async ({
  page,
  stack,
}) => {
  await storeApps(stack, 6);
  const name = await makeLong(stack, 6);
  for (const width of [320, 1440]) {
    await page.setViewportSize({ width, height: 500 });
    await page.goto(`/apps/octo-labs/${name}`);
    await expect(page.getByRole("heading", { level: 1 })).toBeVisible();
    // Only the content: the check takes a tooltip that touches the outline of its button, and what lies under
    // the outline of the skip link, for something that covers. The bars stay in place and painted.
    await page.evaluate(() => {
      for (const element of document.querySelectorAll<HTMLElement>("a, button"))
        if (!element.closest("main")) element.tabIndex = -1;
    });

    const stops = await expectFocusNeverCovered(page);
    // The help, the menu, three links, the open tab and its panel.
    expect(stops.forward).toBe(7);
    expect(stops.backward).toBe(stops.forward);
  }
});
