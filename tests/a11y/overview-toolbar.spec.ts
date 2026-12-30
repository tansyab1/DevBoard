import { answerVisits, removeApps, storeApps } from "@/tests/e2e/support/apps";
import { expect, test } from "@/tests/e2e/support/test";
import { setTheme, THEMES } from "@/tests/e2e/support/theme";
import { expectNoAxeViolations } from "./support/axe";

test.use({ app: "signed-in" });
test.beforeEach(({ page }) => answerVisits(page));

/** accessibility.md §2: a control below 768 px, and the least at any width. */
const TOUCH_TARGET = 44;
const SMALLEST_TARGET = 24;

test.afterEach(({ stack }) => removeApps(stack));

test("the toolbar: no axe finding with results and without, in both themes", async ({
  page,
  stack,
}) => {
  await storeApps(stack, 12);
  for (const width of [320, 768, 1440]) {
    await page.setViewportSize({ width, height: 900 });
    for (const [address, text] of [
      ["/?q=app&sort=name", "Sort by"],
      ["/?q=zzz&status=idea", 'No apps match "zzz" in Idea.'],
    ] as const) {
      await page.goto(address);
      await expect(page.getByRole("main").getByText(text)).toBeVisible();
      for (const theme of THEMES) {
        await setTheme(page, theme);
        await expectNoAxeViolations(page);
      }
    }
  }
});

test("the toolbar: the keyboard reaches each control once and changes the list", async ({
  page,
  stack,
}) => {
  await storeApps(stack, 60);
  await page.setViewportSize({ width: 768, height: 900 });
  await page.goto("/");
  const main = page.getByRole("main");
  const field = main.getByRole("searchbox", { name: "Filter apps" });
  await field.focus();

  await page.keyboard.press("Tab");
  const all = main.getByRole("radio", { name: /^All/ });
  await expect(all).toBeFocused();
  await page.keyboard.press("ArrowRight");
  // The group moves the focus in a step of its own after the key.
  await expect(main.getByRole("radio", { name: /^Idea/ })).toBeFocused();
  await page.keyboard.press("ArrowRight");
  const building = main.getByRole("radio", { name: /^Building/ });
  await expect(building).toBeFocused();
  await page.keyboard.press("Space");
  await expect(building).toBeChecked();
  await expect(main.locator("tr[data-index]")).toHaveCount(7);
  await expect(main.locator("[aria-live=polite]", { hasText: "shown" })).toHaveText("7 apps shown");

  for (const control of [
    main.getByRole("combobox", { name: "Sort by" }),
    main.getByRole("switch", { name: "Full descriptions" }),
    main.getByRole("radio", { name: "Table" }),
  ]) {
    await page.keyboard.press("Tab");
    await expect(control).toBeFocused();
  }
});

test("the toolbar: every control is large enough to touch", async ({ page, stack }) => {
  await storeApps(stack, 12);
  for (const [width, least, address] of [
    // Without the clear button of the field, which is a small one inside a large target.
    [320, TOUCH_TARGET, "/"],
    [768, SMALLEST_TARGET, "/?q=app"],
  ] as const) {
    await page.setViewportSize({ width, height: 900 });
    await page.goto(address);
    const main = page.getByRole("main");
    await expect(main.getByRole("switch", { name: "Full descriptions" })).toBeVisible();
    const small = await main
      .locator("div:has(> div input[type=search]) :is(button, input)")
      .evaluateAll(
        (controls, size) =>
          controls
            .filter((control) => (control as HTMLElement).offsetParent !== null)
            .map((control) => {
              // The area around a control that also takes the click.
              const area = getComputedStyle(control, "::after");
              const box = control.getBoundingClientRect();
              const height = Math.max(box.height, parseFloat(area.height) || 0);
              return { html: control.outerHTML.slice(0, 90), height };
            })
            .filter(({ height }) => height < size),
        least,
      );
    expect(small, `at ${width} px`).toEqual([]);
  }
});
