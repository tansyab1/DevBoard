import type { Page } from "@playwright/test";
import { answerVisits, changeApp, removeApps, storeApps } from "@/tests/e2e/support/apps";
import { makeCommunityHostile, storeCommunity } from "@/tests/e2e/support/community";
import { expect, test } from "@/tests/e2e/support/test";
import { setTheme, THEMES } from "@/tests/e2e/support/theme";
import { expectNoAxeViolations } from "./support/axe";
import { expectFocusNeverCovered } from "./support/focus-cover";
import { expectTextInside } from "./support/text-inside";

test.use({ app: "signed-in" });
test.beforeEach(async ({ page }) => {
  await answerVisits(page);
  await page.route("https://avatars.githubusercontent.com/**", (route) => route.abort());
});
test.afterEach(({ stack }) => removeApps(stack));

const TAB = "/apps/octo-labs/app-4/community";
const panel = (page: Page) => page.getByRole("tabpanel", { name: "Community" });
async function open(page: Page): Promise<void> {
  await page.goto(TAB);
  await expect(panel(page).getByRole("heading", { level: 2, name: "Community" })).toBeVisible();
}

test("the tab Community: no axe finding with items, without items and without a sync", async ({
  page,
  stack,
}) => {
  await storeApps(stack, 4);
  for (const state of ["items", "nothing", "not synced"]) {
    if (state === "items") await storeCommunity(stack, 4);
    if (state === "nothing") {
      await removeApps(stack);
      await storeApps(stack, 4);
      await changeApp(stack, 4, "open_issues = 0, contributors = 0");
    }
    if (state === "not synced") await changeApp(stack, 4, "last_synced_at = null");
    for (const width of [320, 1440]) {
      await page.setViewportSize({ width, height: 900 });
      await open(page);
      for (const theme of THEMES) {
        await setTheme(page, theme);
        await expectNoAxeViolations(page);
      }
    }
  }
});

test("the tab Community: text of 200% stays inside, and no word breaks that has room", async ({
  page,
  stack,
}) => {
  await storeApps(stack, 4);
  await storeCommunity(stack, 4);
  for (const width of [320, 768, 1024]) {
    await page.setViewportSize({ width, height: 900 });
    await open(page);
    await page.evaluate(() => (document.documentElement.style.fontSize = "200%"));
    await expectTextInside(page);
    // Also not where the room beside an avatar is a little smaller than the word.
    const broken = await panel(page)
      .getByText(/ contributions$/)
      .evaluateAll((all) =>
        all
          .filter((each) => {
            const text = each.firstChild as Text;
            const word = document.createRange();
            word.setStart(text, text.data.indexOf(" ") + 1);
            word.setEnd(text, text.length);
            return new Set([...word.getClientRects()].map(({ top }) => top)).size > 1;
          })
          .map(({ textContent }) => textContent),
      );
    expect(broken).toEqual([]);
  }
});

test("the tab Community: each link has 24 px, and the bars never cover the focus", async ({
  page,
  stack,
}) => {
  await storeApps(stack, 4);
  await storeCommunity(stack, 4);
  await makeCommunityHostile(stack, 4);
  for (const width of [320, 1440]) {
    await page.setViewportSize({ width, height: 700 });
    await open(page);
    const small = await panel(page)
      .getByRole("link")
      .evaluateAll((links) =>
        links
          .map((link) => link.getBoundingClientRect())
          .filter((box) => Math.min(box.width, box.height) < 24)
          .map(({ width: wide, height }) => `${wide} x ${height}`),
      );
    expect(small).toEqual([]);
    // Only the tab: the check takes the outline of the skip link for something that covers.
    await page.evaluate(() => {
      const shown = document.querySelector<HTMLElement>("[role=tabpanel]:not([hidden])");
      for (const element of document.querySelectorAll<HTMLElement>("a, button:not([role=tab])"))
        if (!shown?.contains(element)) element.tabIndex = -1;
      if (shown) shown.tabIndex = -1;
    });
    // The open tab and 20 links.
    expect(await expectFocusNeverCovered(page)).toEqual({ forward: 21, backward: 21 });
  }
});
