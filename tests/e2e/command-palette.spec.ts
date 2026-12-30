import type { Page, Route } from "@playwright/test";
import { removeApps, storeApps } from "./support/apps";
import { expect, test } from "./support/test";
import { WIDTHS } from "./support/widths";

test.use({ app: "signed-in" });
test.afterEach(({ stack }) => removeApps(stack));

const SETTINGS = "/settings/appearance";
const button = (page: Page) => page.getByRole("button", { name: "Search apps and actions" });
const palette = (page: Page) => page.getByRole("dialog", { name: "Command palette" });
const field = (page: Page) => page.getByRole("combobox", { name: "Search apps and actions" });
const active = (page: Page) => page.getByRole("option", { selected: true });

async function visit(page: Page, path: string) {
  await page.goto(path, { waitUntil: "networkidle" });
  await expect(button(page)).toBeVisible();
}

for (const keys of ["Control+k", "Meta+k"])
  test(`${keys} opens it, and an app is found and opened by keyboard alone`, async ({
    page,
    stack,
  }) => {
    await storeApps(stack, 12);
    await visit(page, "/");
    await page.keyboard.press(keys);
    await expect(field(page)).toBeFocused();
    await expect(page.getByRole("group", { name: "Apps" })).toBeVisible();

    await page.keyboard.type("app-11");
    await expect(active(page)).toHaveText("octo-labs/app-11");
    const option = await active(page).getAttribute("id");
    await expect(field(page)).toHaveAttribute("aria-activedescendant", String(option));
    await page.keyboard.press("Enter");
    await expect(page).toHaveURL(/\/apps\/octo-labs\/app-11$/);
    await expect(palette(page)).toHaveCount(0);
  });

test("Esc closes it and returns the focus, to a control or to the button", async ({ page }) => {
  await visit(page, SETTINGS);
  const before = page.getByRole("main").getByRole("radio").first();
  await before.focus();
  await page.keyboard.press("Control+k");
  await expect(field(page)).toBeFocused();
  // It is open already, and the browser must not go to its own search field.
  await page.keyboard.press("Control+k");
  await expect(field(page)).toBeFocused();
  await page.keyboard.press("Escape");
  await expect(palette(page)).toHaveCount(0);
  await expect(before).toBeFocused();

  await button(page).click();
  await expect(field(page)).toBeFocused();
  await page.keyboard.press("Escape");
  await expect(button(page)).toBeFocused();
});

test("an action runs after it has closed, and a page of the settings opens", async ({ page }) => {
  await visit(page, "/");
  const html = page.locator("html");
  await page.emulateMedia({ colorScheme: "light" });
  await expect(html).not.toHaveClass(/dark/);
  await page.keyboard.press("Control+k");
  await expect(field(page)).toBeFocused();
  await page.keyboard.type("theme");
  await page.keyboard.press("Enter");
  await expect(html).toHaveClass(/dark/);
  await expect(palette(page)).toHaveCount(0);

  await page.keyboard.press("Control+k");
  await expect(field(page)).toBeFocused();
  await page.keyboard.type("settings account");
  await page.keyboard.press("Enter");
  await expect(page).toHaveURL(/\/settings\/account$/);
  await expect(page.getByRole("main")).toBeFocused();
});

test("arrow keys move through the list and keep the option in view", async ({ page, stack }) => {
  await storeApps(stack, 60);
  await visit(page, "/");
  await page.keyboard.press("Control+k");
  await expect(page.getByRole("group", { name: "Apps" })).toBeVisible();
  const first = await active(page).innerText();
  for (let step = 0; step < 15; step += 1) await page.keyboard.press("ArrowDown");
  await expect(active(page)).toBeInViewport({ ratio: 1 });
  await expect(active(page)).not.toHaveText(first);
  await page.keyboard.press("End");
  await expect(active(page)).toHaveText("Sign out");
  await expect(active(page)).toBeInViewport({ ratio: 1 });
  await page.keyboard.press("Home");
  await expect(active(page)).toHaveText(first);
  await expect(active(page)).toBeInViewport({ ratio: 1 });
});

test("without the list of apps it still has the screens and the actions", async ({ page }) => {
  await visit(page, SETTINGS);
  await page.route("**/api/v1/apps*", (route) => route.fulfill({ status: 400, body: "" }));
  await button(page).click();
  await expect(palette(page).getByText("App search unavailable")).toBeVisible();
  await expect(page.getByRole("group", { name: "Go to" })).toBeVisible();
  await expect(page.getByRole("group", { name: "Actions" })).toBeVisible();
  await expect(page.getByRole("group", { name: "Apps" })).toHaveCount(0);
});

/** Holds or refuses every script that is not in the page yet. */
async function stopNewScripts(page: Page, stop: (route: Route) => Promise<void> | void) {
  const pattern = "**/_next/static/**/*.js*";
  await page.route(pattern, stop);
  return () => page.unroute(pattern);
}

test("when its part cannot load, every entry is there as a button, and later the search", async ({
  page,
}) => {
  await visit(page, SETTINGS);
  const errors: Error[] = [];
  page.on("pageerror", (error) => errors.push(error));
  const allow = await stopNewScripts(page, (route) => route.abort());
  await button(page).hover();
  await page.keyboard.press("Control+k");
  await expect(palette(page).getByText("App search unavailable")).toBeVisible();
  // The field that had the focus is gone, and Tab goes on through the entries.
  await expect(palette(page).getByRole("button", { name: "Overview" })).toBeFocused();
  await page.keyboard.press("Tab");
  await expect(palette(page).getByRole("button").nth(1)).toBeFocused();
  await page.keyboard.press("Escape");
  await expect(palette(page)).toHaveCount(0);

  expect(errors).toEqual([]);

  await allow();
  await page.keyboard.press("Control+k");
  await expect(field(page)).toBeFocused();
});

test("letters typed while its part is slow are kept", async ({ page, stack }) => {
  await storeApps(stack, 12);
  await visit(page, SETTINGS);
  const gate = Promise.withResolvers<undefined>();
  let held = 0;
  await stopNewScripts(page, async (route) => {
    held += 1;
    await gate.promise;
    await route.continue();
  });
  await page.keyboard.press("Control+k");
  const early = palette(page).getByRole("textbox", { name: "Search apps and actions" });
  await expect(early).toBeFocused();
  await page.keyboard.type("app-7");
  await expect.poll(() => held).toBeGreaterThan(0);
  gate.resolve(undefined);
  await expect(field(page)).toBeFocused();
  await page.keyboard.press("Backspace");
  await page.keyboard.type("8");
  await expect(field(page)).toHaveValue("app-8");
  await expect(active(page)).toHaveText("octo-labs/app-8");
});

test("200 apps: a letter shows its results within 100 ms", async ({ page, stack }) => {
  await storeApps(stack, 200);
  await visit(page, "/");
  await page.keyboard.press("Control+k");
  await expect(palette(page).getByRole("option")).toHaveCount(208);
  const times: number[] = [];
  for (const letter of "app-19") {
    times.push(
      await page.evaluate((text) => {
        const input = document.querySelector<HTMLInputElement>("[cmdk-input]");
        if (!input) throw new Error("no field");
        const start = performance.now();
        document.execCommand("insertText", false, text);
        // Reads the layout, so that the work of the browser counts too.
        document.querySelector("[cmdk-list]")?.getBoundingClientRect();
        return performance.now() - start;
      }, letter),
    );
  }
  await expect(active(page)).toHaveText("octo-labs/app-19");
  test.info().annotations.push({ type: "ms per letter", description: times.join(", ") });
  expect(times.toSorted((a, b) => a - b)[Math.floor(times.length / 2)]).toBeLessThan(100);
});

for (const fontSize of ["100%", "200%"])
  test(`fits every width with text of ${fontSize}`, async ({ page, stack }) => {
    await storeApps(stack, 12);
    await page.emulateMedia({ reducedMotion: "reduce" });
    await visit(page, "/");
    await page.evaluate((size) => (document.documentElement.style.fontSize = size), fontSize);
    for (const width of WIDTHS) {
      await page.setViewportSize({ width, height: 640 });
      await button(page).click();
      await expect(field(page)).toBeFocused();
      const room = await palette(page).evaluate((dialog) => {
        const { left, right, top, bottom, width: wide } = dialog.getBoundingClientRect();
        const list = dialog.querySelector("[cmdk-list]");
        return {
          isInside: left >= 8 && right <= innerWidth - 8 && top >= 0 && bottom <= innerHeight,
          overflow: list ? list.scrollWidth - list.clientWidth : -1,
          pageOverflow: document.documentElement.scrollWidth - document.documentElement.clientWidth,
          wide,
        };
      });
      expect(room, `${width} px`).toMatchObject({ isInside: true, overflow: 0, pageOverflow: 0 });
      // The edge is in rem, so it grows with the text.
      const edge = fontSize === "100%" ? 16 : 32;
      if (width < 1024) expect(room.wide).toBe(width - edge);
      else if (fontSize === "100%") expect(room.wide).toBe(640);
      await page.keyboard.press("End");
      await expect(active(page)).toBeInViewport({ ratio: 1 });
      await page.keyboard.press("Escape");
      await expect(palette(page)).toHaveCount(0);
    }
  });
