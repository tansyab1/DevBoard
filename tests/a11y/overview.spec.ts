import { removeApps, storeApps } from "@/tests/e2e/support/apps";
import { expect, test } from "@/tests/e2e/support/test";
import { setTheme, THEMES } from "@/tests/e2e/support/theme";
import { expectNoAxeViolations } from "./support/axe";
import { expectFocusNeverCovered } from "./support/focus-cover";

test.use({ app: "signed-in" });

/** accessibility.md §2: in a table. */
const SMALLEST_TARGET = 24;

test.afterEach(({ stack }) => removeApps(stack));

test("the overview: no axe finding in both layouts and themes, also with a breakdown open", async ({
  page,
  stack,
}) => {
  await storeApps(stack, 120);
  for (const width of [768, 1440]) {
    await page.setViewportSize({ width, height: 900 });
    await page.goto("/");
    await expect(page.getByRole("table")).toBeVisible();
    for (const theme of THEMES) {
      await setTheme(page, theme);
      await expectNoAxeViolations(page);
      await page
        .getByRole("button", { name: /show breakdown$/ })
        .first()
        .click();
      await expect(page.getByRole("dialog", { name: "Attention score" })).toBeVisible();
      await expectNoAxeViolations(page);
      await page.keyboard.press("Escape");

      const menu = page.getByRole("button", { name: /^Actions for/ }).first();
      await menu.click();
      await expect(page.getByRole("menu")).toBeVisible();
      await expectNoAxeViolations(page);
      await page.getByRole("menuitem", { name: "Hide app" }).click();
      // The message waits under the pointer. axe can take longer than its 10 seconds.
      await page.getByRole("button", { name: "Undo" }).hover();
      await expectNoAxeViolations(page);
      await page.getByRole("button", { name: "Undo" }).click();
      await expect(page.getByText(/ restored\.$/)).toBeVisible();
      await expectNoAxeViolations(page);
      await page
        .getByRole("region", { name: "Notifications" })
        .getByRole("button", { name: "Close" })
        .last()
        .click();
    }
    const small = await page.evaluate(
      (least) =>
        [...document.querySelectorAll<HTMLElement>("tr[data-index] :is(a, button)")]
          .filter((element) => element.closest("th") === null && element.offsetParent !== null)
          .filter(({ offsetWidth, offsetHeight }) => Math.min(offsetWidth, offsetHeight) < least)
          .map((element) => element.outerHTML),
      SMALLEST_TARGET,
    );
    expect(small).toEqual([]);
  }
});

test("the overview: the mark of a flagged row and the header line stay in forced colours", async ({
  page,
  stack,
}) => {
  await storeApps(stack, 5);
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.emulateMedia({ forcedColors: "active" });
  await page.goto("/");
  await expect(page.locator("tr[data-index]")).toHaveCount(5);

  const look = await page.getByRole("table").evaluate((table) => {
    const flagged = table.querySelector("tr[data-index] > *");
    const head = table.querySelector("thead tr");
    if (!flagged || !head) throw new Error("The table has no row.");
    const canvas = getComputedStyle(document.body).backgroundColor;
    const mark = getComputedStyle(flagged, "::before").backgroundColor;
    const { borderBottomWidth, borderBottomStyle } = getComputedStyle(
      head.querySelector("th") ?? head,
    );
    return { isMarkVisible: mark !== canvas, line: `${borderBottomWidth} ${borderBottomStyle}` };
  });

  expect(look).toEqual({ isMarkVisible: true, line: "1px solid" });
});

// One more than the list shows without a window. It takes a test for each width to stay in the time limit.
for (const width of [768, 1440]) {
  test(`the overview: the bars never cover the focus in a virtual list at ${width} px`, async ({
    page,
    stack,
  }) => {
    // About 500 stops, and the way back.
    test.setTimeout(360_000);
    await storeApps(stack, 101);
    await page.setViewportSize({ width, height: 800 });
    await page.goto("/");
    await expect(page.locator("tr[data-index]").first()).toBeVisible();
    // Only the content. The bars stay in place and painted, but the check takes a tooltip that touches the
    // outline of their buttons, and what lies under the outline of the skip link, for something that covers.
    // One stop has to stay, the account menu: a round ends where it began, and the rows come and go.
    await page.evaluate(() => {
      for (const element of document.querySelectorAll<HTMLElement>("a, button"))
        if (!element.closest("main") && !element.textContent.startsWith("Account menu"))
          element.tabIndex = -1;
    });

    const stops = await expectFocusNeverCovered(page);

    // Name, score and repository of each app at least, and the menu.
    expect(stops.forward).toBeGreaterThanOrEqual(304);
    expect(stops.backward).toBe(stops.forward);
  });
}
