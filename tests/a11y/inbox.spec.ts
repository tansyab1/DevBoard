import { removeInbox, storeInbox } from "@/tests/e2e/support/inbox";
import { expect, test } from "@/tests/e2e/support/test";
import { setTheme, THEMES } from "@/tests/e2e/support/theme";
import { expectNoAxeViolations } from "./support/axe";
import { expectFocusNeverCovered } from "./support/focus-cover";

test.use({ app: "signed-in" });
test.afterEach(({ stack }) => removeInbox(stack));

test("the inbox: no axe finding with items, filters and nothing, in both themes", async ({
  page,
  stack,
}) => {
  await storeInbox(stack, 12);
  for (const width of [320, 1440]) {
    await page.setViewportSize({ width, height: 900 });
    for (const theme of THEMES) {
      await page.goto("/inbox");
      await expect(page.locator("[data-item]")).toHaveCount(12);
      await setTheme(page, theme);
      await expectNoAxeViolations(page);

      if (width === 320) {
        await page.getByRole("button", { name: "Filters" }).click();
        await expect(page.getByRole("dialog", { name: "Filters" })).toBeVisible();
        await expectNoAxeViolations(page);
      }
      await page.getByRole("button", { name: "App All apps" }).click();
      await expect(page.getByRole("combobox", { name: "Find an app" })).toBeFocused();
      await expectNoAxeViolations(page);
      await page.keyboard.press("Escape");
      if (width === 320) await page.keyboard.press("Escape");

      await page.goto("/inbox?app=00000000-0000-4000-8000-000000000000");
      await expect(page.getByRole("button", { name: "Clear filters" })).toBeVisible();
      await expectNoAxeViolations(page);

      // Only the browser asks for this list.
      await page.route(/api\/v1\/inbox-items/, (route) => route.fulfill({ status: 503 }));
      await page.getByRole("button", { name: "Clear filters" }).click();
      const alert = page.getByRole("main").getByRole("alert");
      await expect(alert).toBeVisible({ timeout: 20_000 });
      await expectNoAxeViolations(page);
      await page.unroute(/api\/v1\/inbox-items/);
    }
  }
});

for (const width of [320, 1440]) {
  test(`the inbox: the bars never cover the focus in a virtual list at ${width} px`, async ({
    page,
    stack,
  }) => {
    test.setTimeout(400_000);
    await storeInbox(stack, 110);
    await page.setViewportSize({ width, height: 900 });
    await page.goto("/inbox");
    for (const first of [51, 101]) {
      await page.getByRole("button", { name: "Load more" }).click();
      await expect(page.getByRole("link", { name: `Item ${first} that` })).toBeFocused();
    }
    // Only the content, as in the test of the overview. The account menu stays, where a round ends.
    await page.evaluate(() => {
      for (const element of document.querySelectorAll<HTMLElement>("a, button"))
        if (!element.closest("main") && !element.textContent.startsWith("Account menu"))
          element.tabIndex = -1;
    });
    // From the top. A round that begins among the rows meets them a second time as new elements.
    await page.getByRole("heading", { level: 1 }).click();
    const { forward, backward } = await expectFocusNeverCovered(page);
    // The title and the button of each item, and the menu.
    expect(forward).toBeGreaterThan(220);
    expect(backward).toBe(forward);
  });
}
