import type { Page } from "@playwright/test";
import {
  answerVisits,
  changeApp,
  leavePurged,
  makeLong,
  removeApps,
  storeApps,
} from "./support/apps";
import { expect, test } from "./support/test";

test.use({ app: "signed-in" });
test.beforeEach(({ page }) => answerVisits(page));
test.afterEach(({ stack }) => removeApps(stack));

type Stack = Parameters<typeof storeApps>[0];
const HIDDEN = "visibility = 'hidden', hidden_at = '2026-12-03 06:00Z'";
const button = (page: Page, name: string) => page.getByRole("button", { name, exact: true });
const toastText = (page: Page, text: string) =>
  page.getByRole("region", { name: "Notifications" }).getByText(text, { exact: true });
const answerTo = (page: Page, method: string) =>
  page.waitForResponse((answer) => answer.request().method() === method && answer.ok());

/**
 * Hiding refreshes the page for the date. In Firefox, that ends a reload that begins before its end, so this one
 * begins again. Not `networkidle`: with a request that was ended, it can wait for ever there.
 */
async function reload(page: Page) {
  await expect(async () => {
    await page.reload();
  }).toPass();
}

/** `count` apps, of which the first `hidden` are hidden. */
async function open(page: Page, stack: Stack, count: number, hidden: number, width = 1440) {
  await storeApps(stack, count);
  for (let number = 1; number <= hidden; number += 1) await changeApp(stack, number, HIDDEN);
  await page.setViewportSize({ width, height: 900 });
  await page.goto("/settings/apps");
  await expect(page.getByRole("heading", { name: `Hidden apps (${hidden})` })).toBeVisible();
  await expect(
    page.getByRole("heading", { name: `Visible apps (${count - hidden})` }),
  ).toBeVisible();
}

for (const width of [320, 1440])
  test(`hide and unhide by keyboard at ${width} px, and both last`, async ({ page, stack }) => {
    await open(page, stack, 4, 1, width);
    await expect(page.getByText("Hidden 3 Dec 2026")).toBeVisible();
    const hides = page.getByRole("button", { name: /^Hide / });
    const [first = "", second = ""] = await hides.evaluateAll((all) =>
      all.map((each) => each.getAttribute("aria-label") ?? ""),
    );
    const name = first.replace("Hide ", "");

    const isHidden = answerTo(page, "PATCH");
    await button(page, first).focus();
    await page.keyboard.press("Enter");
    await expect(button(page, second)).toBeFocused();
    await expect(
      toastText(page, `${name} hidden. It won't sync until you unhide it.`),
    ).toBeVisible();
    await isHidden;
    await reload(page);
    await expect(page.getByRole("heading", { name: "Hidden apps (2)" })).toBeVisible();

    const isBack = answerTo(page, "PATCH");
    await button(page, `Unhide ${name}`).focus();
    await page.keyboard.press("Enter");
    await expect(page.getByRole("button", { name: /^Unhide / })).toBeFocused();
    await expect(toastText(page, `${name} restored. Syncing now.`)).toBeVisible();
    await isBack;
    await reload(page);
    await expect(button(page, first)).toBeVisible();
  });

test("purge by keyboard: Cancel first, then the ID is all that stays, and it can come back", async ({
  page,
  stack,
}) => {
  await open(page, stack, 3, 2);
  const purge = button(page, "Purge data for octo-labs/app-1…");
  await purge.focus();
  await page.keyboard.press("Enter");
  const dialog = page.getByRole("alertdialog");
  await expect(dialog.getByRole("button", { name: "Cancel" })).toBeFocused();
  await page.keyboard.press("Enter");
  await expect(dialog).toHaveCount(0);
  await expect(purge).toBeFocused();

  await page.keyboard.press("Enter");
  await expect(dialog.getByRole("button", { name: "Cancel" })).toBeFocused();
  await page.keyboard.press("Tab");
  await expect(dialog.getByRole("button", { name: "Purge data" })).toBeFocused();
  await page.keyboard.press("Enter");
  await expect(toastText(page, "Data purged for octo-labs/app-1.")).toBeVisible();
  const readmit = button(page, "Unhide and re-import repository 900001");
  await expect(readmit).toBeFocused();

  await reload(page);
  await expect(page.getByText("Purged repository · ID 900001")).toBeVisible();
  await expect(page.getByText("octo-labs/app-1", { exact: true })).toHaveCount(0);
  await expect(button(page, "Unhide octo-labs/app-2")).toBeVisible();

  const isAllowed = answerTo(page, "DELETE");
  await readmit.click();
  await isAllowed;
  await expect(toastText(page, "Repository 900001 is importing again.")).toBeVisible();
  await expect(page.getByText("Purged repository · ID 900001")).toHaveCount(0);
});

test("another tab: a purge of an app that is visible again deletes nothing", async ({
  page,
  stack,
}) => {
  await open(page, stack, 2, 1);
  await button(page, "Purge data for octo-labs/app-1…").click();
  await changeApp(stack, 1, "visibility = 'visible', hidden_at = null");
  await page.getByRole("alertdialog").getByRole("button", { name: "Purge data" }).press("Enter");
  await expect(page.getByRole("alertdialog")).toContainText("made visible in another tab");
  await page.getByRole("alertdialog").getByRole("button", { name: "Close" }).click();
  await expect(button(page, "Hide octo-labs/app-1")).toBeVisible();
});

for (const [width, height] of [
  [390, 844],
  [320, 640],
] as const)
  test(`a double tap at ${width} px opens the dialog and does not confirm`, async ({
    page,
    stack,
  }) => {
    await open(page, stack, 8, 6);
    await page.setViewportSize({ width, height });
    let count = 0;
    await page.route("**/purge", (route) => {
      count += 1;
      return route.abort();
    });
    const purge = button(page, "Purge data for octo-labs/app-1…");
    const dialog = page.getByRole("alertdialog");
    const confirm = dialog.getByRole("button", { name: "Purge data" });
    const middleOf = async (one: typeof purge) => {
      const box = await one.boundingBox();
      if (!box) throw new Error("It is not on the page");
      return { x: box.x + box.width / 2, y: box.y + box.height / 2 };
    };
    await purge.click();
    await expect(confirm).toBeVisible();
    const target = await middleOf(confirm);
    await page.keyboard.press("Escape");
    await expect(dialog).toHaveCount(0);

    for (const pause of [80, 250]) {
      // The worst place: the button that opens it lies under the one that confirms.
      const { y } = await middleOf(purge);
      await page.evaluate((by) => window.scrollBy(0, by), y - target.y);
      const { x, y: at } = await middleOf(purge);
      expect(Math.abs(at - target.y)).toBeLessThan(5);
      await page.mouse.click(x, at);
      await page.waitForTimeout(pause);
      await page.mouse.click(x, at);
      await expect(dialog).toBeVisible();
      // Longer than the pause of the button, so that a late request would be seen.
      await page.waitForTimeout(700);
      expect(count).toBe(0);
      const isUnder = await confirm.evaluate(
        (one, [left = 0, top = 0]) => one.contains(document.elementFromPoint(left, top)),
        [x, at],
      );
      expect(isUnder).toBe(true);
      if (pause === 80) {
        await page.keyboard.press("Escape");
        await expect(dialog).toHaveCount(0);
      }
    }

    // A press after that confirms. Nobody answers here, and the next button is as high as the others.
    await confirm.click();
    const again = dialog.getByRole("button", { name: "Check again" });
    await expect(again).toBeVisible({ timeout: 15_000 });
    expect(count).toBe(4);
    expect((await again.boundingBox())?.height).toBeGreaterThanOrEqual(44);
  });

test("a second tap that the page handles late does not confirm", async ({ page, stack }) => {
  test.skip(
    page.context().browser()?.browserType().name() !== "chromium",
    "Only Chromium takes the time of a press.",
  );
  await open(page, stack, 2, 1);
  let count = 0;
  await page.route("**/purge", (route) => {
    count += 1;
    return route.abort();
  });
  await button(page, "Purge data for octo-labs/app-1…").click();
  const openedAt = Date.now();
  const confirm = page.getByRole("alertdialog").getByRole("button", { name: "Purge data" });
  await expect(confirm).toBeVisible();
  const box = await confirm.boundingBox();
  if (!box) throw new Error("It is not on the page");
  const delay = page.evaluate(
    () =>
      new Promise<number>((resolve) => {
        const report = (event: Event) => resolve(performance.now() - event.timeStamp);
        addEventListener("click", report, { capture: true, once: true });
      }),
  );
  // Longer than the pause of the button.
  await page.waitForTimeout(1_000);
  const cdp = await page.context().newCDPSession(page);
  const [x, y] = [box.x + box.width / 2, box.y + box.height / 2];
  for (const type of ["mousePressed", "mouseReleased"] as const)
    await cdp.send("Input.dispatchMouseEvent", {
      ...{ type, x, y, button: "left", clickCount: 1 },
      timestamp: (openedAt + 100) / 1_000,
    });
  expect(await delay).toBeGreaterThan(500);
  await page.waitForTimeout(300);
  expect(count).toBe(0);

  await confirm.click();
  await expect.poll(() => count).toBeGreaterThan(0);
});

test("200 apps: search, 20 on a page", async ({ page, stack }) => {
  test.slow();
  await open(page, stack, 200, 0);
  await expect(page.getByRole("rowheader")).toHaveCount(20);
  await expect(page.getByText("Page 1 of 10")).toBeVisible();
  await button(page, "Next page").click();
  await expect(page.getByText("Page 2 of 10")).toBeVisible();
  await page.getByLabel("Find an app").fill("app-19");
  await expect(page.getByRole("rowheader").first()).toContainText("app-19");
  await expect(page.getByText(/^Page /)).toHaveCount(0);
});

for (const [width, text] of [
  [320, "100%"],
  [320, "200%"],
  [768, "200%"],
  [1440, "200%"],
] as const)
  test(`the longest names fit at ${width} px with text at ${text}`, async ({ page, stack }) => {
    await storeApps(stack, 4);
    await makeLong(stack, 1);
    await page.setViewportSize({ width, height: 900 });
    const show = async (action: RegExp) => {
      await page.goto("/settings/apps");
      await page.evaluate((size) => (document.documentElement.style.fontSize = size), text);
      const button = page.getByRole("button", { name: action });
      await expect(button).toBeVisible();
      return button;
    };
    await show(/^Hide octo-labs\/W/);
    const fits = () =>
      page.evaluate(() => {
        const { scrollWidth, clientWidth } = document.documentElement;
        const cut = [
          ...document.querySelectorAll("main button, main th, main li, [role=alertdialog] *"),
        ]
          .filter((each) => each.checkVisibility() && each.getBoundingClientRect().width > 1)
          .filter((each) => {
            const { left, right } = each.getBoundingClientRect();
            return left < -1 || right > clientWidth + 1;
          });
        return { isWider: scrollWidth > clientWidth, cut: cut.map((each) => each.textContent) };
      });
    const whole = { isWider: false, cut: [] };
    expect(await fits()).toEqual(whole);
    await changeApp(stack, 1, HIDDEN);
    const purge = await show(/^Purge data for/);
    expect(await fits()).toEqual(whole);
    await purge.click();
    await expect(page.getByRole("alertdialog")).toBeVisible();
    expect(await fits()).toEqual(whole);
    // Each button can be reached.
    for (const name of ["Cancel", "Purge data"]) {
      const one = page.getByRole("alertdialog").getByRole("button", { name });
      await one.scrollIntoViewIfNeeded();
      await expect(one).toBeInViewport({ ratio: 1 });
    }
  });

for (const width of [320, 375, 768])
  test(`nothing is too wide at ${width} px with text at 200%, whatever the lists hold`, async ({
    page,
    stack,
  }) => {
    test.slow();
    await page.setViewportSize({ width, height: 900 });
    const problems = async (what: string) => {
      await page.evaluate(() => (document.documentElement.style.fontSize = "200%"));
      const found = await page.evaluate(() => {
        const { scrollWidth, clientWidth } = document.documentElement;
        const isWider = scrollWidth > clientWidth ? [`the page is ${scrollWidth} px wide`] : [];
        const cut = [...document.querySelectorAll("main :is(button, a), [role=alertdialog] button")]
          .filter((each) => each.checkVisibility() && !each.closest("nav"))
          .filter((each) => {
            const { left, right } = each.getBoundingClientRect();
            return left < 0 || right > clientWidth || each.scrollWidth > each.clientWidth + 1;
          });
        return [...isWider, ...cut.map((each) => `"${each.textContent}" is cut`)];
      });
      return found.map((problem) => `${what}: ${problem}`);
    };
    const show = async (visible: number, hidden: number) => {
      await page.goto("/settings/apps");
      for (const name of [`Visible apps (${visible})`, `Hidden apps (${hidden})`])
        await expect(page.getByRole("heading", { name })).toBeVisible();
    };

    await show(0, 0);
    const found = await problems("no app");

    await storeApps(stack, 23);
    await makeLong(stack, 1);
    await changeApp(stack, 1, HIDDEN);
    await leavePurged(stack, 2);
    await show(21, 2);
    await expect(button(page, "Unhide and re-import repository 900002")).toBeVisible();
    await expect(page.getByText("Page 1 of 2")).toBeVisible();
    found.push(...(await problems("all lists")));

    await page.getByRole("button", { name: /^Purge data for/ }).click();
    await expect(page.getByRole("alertdialog")).toBeVisible();
    found.push(...(await problems("the dialog")));
    await page.keyboard.press("Escape");
    await page.getByLabel("Find an app").fill("W".repeat(100));
    await expect(page.getByText(/^No apps match/)).toBeVisible();
    found.push(...(await problems("no match")));
    expect(found).toEqual([]);
  });
