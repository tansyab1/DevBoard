import { answerVisits, removeApps, storeApps } from "@/tests/e2e/support/apps";
import { expect, test } from "@/tests/e2e/support/test";
import { setTheme, THEMES } from "@/tests/e2e/support/theme";
import { expectNoAxeViolations } from "./support/axe";
import { expectFocusNeverCovered } from "./support/focus-cover";

test.use({ app: "signed-in" });
test.beforeEach(({ page }) => answerVisits(page));
test.afterEach(({ stack }) => removeApps(stack));

const APP = "/apps/octo-labs/app-2";

test("the tabs of S3: no axe finding on any tab in both themes, and 24 px high at least", async ({
  page,
  stack,
}) => {
  await storeApps(stack, 2);
  await page.setViewportSize({ width: 320, height: 900 });
  for (const path of ["", "/releases", "/community", "/trends"]) {
    await page.goto(APP + path);
    await expect(page.getByRole("heading", { level: 1, name: "app-2" })).toBeVisible();
    for (const theme of THEMES) {
      await setTheme(page, theme);
      await expectNoAxeViolations(page);
    }
  }
  // accessibility.md §2: the press area is higher than the label.
  const wrong = await page.getByRole("tab").evaluateAll((tabs) =>
    tabs.flatMap((tab) => {
      tab.scrollIntoView({ inline: "center", block: "nearest" });
      const { x, width, y, height } = tab.getBoundingClientRect();
      const at = (middle: number) => document.elementFromPoint(x + width / 2, middle);
      const middle = y + height / 2;
      const heights = [...Array(60).keys()].filter((row) => tab.contains(at(middle - 30 + row)));
      return heights.length < 24 ? [`${tab.textContent}: ${heights.length} px`] : [];
    }),
  );
  expect(wrong).toEqual([]);
});

test("the tabs of S3: the bars never cover the focus in a long panel", async ({ page, stack }) => {
  await storeApps(stack, 2);
  for (const width of [320, 1024]) {
    await page.setViewportSize({ width, height: 700 });
    await page.goto(`${APP}/releases`);
    await expect(page.getByRole("heading", { level: 1, name: "app-2" })).toBeVisible();
    // T-084 fills the panel. The panel itself is higher than the window then, so only its links count.
    await page.evaluate(() => {
      const panel = document.querySelector<HTMLElement>("[role=tabpanel]:not([hidden])");
      if (!panel) return;
      for (let number = 0; number < 30; number++) {
        const link = document.createElement("a");
        Object.assign(link, { href: `#${number}`, textContent: `Release ${number}` });
        Object.assign(link.style, { display: "block", margin: "0 0 70px" });
        panel.append(link);
      }
      panel.tabIndex = -1;
      for (const element of document.querySelectorAll<HTMLElement>("a, button:not([role=tab])"))
        if (!panel.contains(element)) element.tabIndex = -1;
    });
    const stops = await expectFocusNeverCovered(page);
    // The open tab and the links.
    expect(stops).toEqual({ forward: 31, backward: 31 });
  }
});

test("the tabs of S3: forced colours still mark the open tab", async ({ page, stack }) => {
  await storeApps(stack, 2);
  await page.emulateMedia({ forcedColors: "active" });
  await page.goto(`${APP}/community`);
  const shown = await page.getByRole("tab").evaluateAll((tabs) =>
    tabs
      .filter((tab) => {
        const mark = tab.querySelector("[data-slot=tabs-indicator]");
        if (!mark) return false;
        const { visibility, borderBottomWidth } = getComputedStyle(mark);
        return visibility === "visible" && Number.parseFloat(borderBottomWidth) > 0;
      })
      .map(({ textContent }) => textContent),
  );
  expect(shown).toEqual(["Community"]);
});
