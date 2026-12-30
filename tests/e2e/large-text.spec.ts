import type { Locator, Page } from "@playwright/test";
import {
  answerVisits,
  changeApp,
  removeApps,
  storeApps,
  withoutReadableApps,
} from "./support/apps";
import { checkUntil, installApp, startWithoutApp } from "./support/connection";
import { expect, test } from "./support/test";
import { setTheme, THEMES } from "./support/theme";
import { WIDTHS } from "./support/widths";

test.use({ app: "signed-in" });

const setTextSize = (page: Page, size: string) =>
  page.evaluate((value) => void (document.documentElement.style.fontSize = value), size);

/** The words of an element that are cut or stand in more than one line. A path such as "owner/repo" may break. */
const damagedWords = (element: Locator) =>
  element.evaluate((root) => {
    const { right: end, bottom } = root.getBoundingClientRect();
    const words: string[] = [];
    const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
    while (walker.nextNode()) {
      const node = walker.currentNode as Text;
      if (node.parentElement?.closest(".sr-only")) continue;
      for (const { 0: word, index } of node.data.matchAll(/[^\s-]+-?/g)) {
        const range = document.createRange();
        range.setStart(node, index);
        range.setEnd(node, index + word.length);
        const rects = [...range.getClientRects()].filter(({ width }) => width > 0);
        const isBroken = new Set(rects.map(({ top }) => Math.round(top))).size > 1;
        const isCut = rects.some((rect) => rect.right > end + 1 || rect.bottom > bottom + 1);
        if (isCut || (isBroken && !word.includes("/"))) words.push(word);
      }
    }
    return words;
  });

/** Every alert has whole words on the smallest screen with 200% text (WCAG 1.4.4), and an icon beside the text else. */
async function expectReadableAlert(page: Page, text: string) {
  const alert = page.locator("[data-slot=alert], [data-slot=app-load-failed]").filter({
    hasText: text,
  });
  await expect(alert).toBeVisible();
  for (const theme of THEMES) {
    await setTheme(page, theme);
    for (const [width, size] of [
      [320, "200%"],
      [375, "200%"],
      [320, "150%"],
      [320, "100%"],
    ] as const) {
      await page.setViewportSize({ width, height: 900 });
      await setTextSize(page, size);
      expect(await damagedWords(alert), `${theme}, ${width} px, ${size}`).toEqual([]);
      if (width === 320 && size === "200%") expect(await shareOfText(alert)).toBeGreaterThan(0.85);
    }
    // The last size above: normal text.
    for (const width of WIDTHS) {
      await page.setViewportSize({ width, height: 900 });
      expect(await isIconBeside(alert), `${theme}, ${width} px`).toBe(true);
    }
  }
}

/** How much of the width of the alert its text has. */
const shareOfText = (alert: Locator) =>
  alert.evaluate((root) => {
    const text = root.querySelector("[data-slot=alert-description]")?.getBoundingClientRect();
    return (text?.width ?? 0) / root.getBoundingClientRect().width;
  });

const isIconBeside = (alert: Locator) =>
  alert.evaluate((root) => {
    const icon = root.querySelector(":scope > svg")?.getBoundingClientRect();
    const text = root.querySelector("[data-slot=alert-description]")?.getBoundingClientRect();
    return !!icon && !!text && icon.right < text.left && icon.top < text.bottom;
  });

for (const [query, text] of [
  ["error=sign_in_failed", "GitHub sign-in didn't complete"],
  ["deleted=1", "All DevBoard data was deleted"],
  ["signedOut=all", "You're signed out everywhere"],
] as const) {
  test(`the alert "${text}" is readable with large text`, async ({ page, stack }) => {
    const name = "__Host-devboard_signed_out";
    await page
      .context()
      .addCookies([
        { name, value: "all", domain: new URL(stack.appUrl).hostname, path: "/", secure: true },
      ]);
    await page.goto(`/sign-in?${query}`);
    await expectReadableAlert(page, text);
  });
}

test.describe("the alerts of the first step", () => {
  test.beforeEach(({ page, github }) => startWithoutApp(page, github));
  test.afterEach(async ({ page, github }) => {
    await page.unrouteAll({ behavior: "ignoreErrors" });
    await installApp(github);
  });

  const manageUrl = "https://github.com/settings/apps/devboard-octo";
  for (const [change, text] of [
    [{}, "installation didn't finish"],
    [{ status: "suspended", manageUrl }, "is suspended on GitHub"],
    [{ status: "excess_permissions", manageUrl }, "more access than it needs"],
    [{ lastSyncError: "connection_error", manageUrl }, "couldn't connect to GitHub"],
    [{ status: "suspended", manageUrl }, "Couldn't check the GitHub connection."],
  ] as const) {
    test(`"${text}" is readable with large text`, async ({ page }) => {
      const data = {
        ...{ status: "not_installed", repositorySelection: null, grantedCount: 0, permissions: [] },
        ...{
          installUrl: "https://github.com/apps/devboard-octo/installations/new",
          manageUrl: null,
        },
        ...{ lastSyncError: null, ...change },
      };
      const meta = { serverTime: "2026-12-29T06:05:00Z" };
      await page.route("**/api/v1/github-connection", (route) =>
        route.fulfill({ json: { data, meta } }),
      );
      await page.route("**/api/v1/github-connection/checks", (route) => route.abort());
      await page.goto("/onboarding?step=connect");
      if (text.startsWith("Couldn't check")) {
        await page.getByRole("button", { name: "Check again" }).click();
      }
      await expectReadableAlert(page, text);
    });
  }
});

test("the alerts of the second step are readable with large text", async ({ page, github }) => {
  await installApp(github);
  await checkUntil(page, "connected");
  await page.route("**/api/v1/import-preview?*", (route) => route.abort());
  await page.goto("/onboarding?step=scope");
  await expectReadableAlert(page, "Couldn't count the repositories.");

  await page.unroute("**/api/v1/import-preview?*");
  await page.route("**/api/v1/imports", (route) => route.abort());
  await page.getByRole("button", { name: "Retry" }).click();
  await page.getByRole("button", { name: "Start import" }).click();
  await expectReadableAlert(page, "Couldn't start the import.");
});

test.describe("with stored apps", () => {
  test.beforeEach(async ({ page, stack }) => {
    await answerVisits(page);
    await storeApps(stack, 6);
  });
  test.afterEach(({ stack }) => removeApps(stack));

  test("the alert of an app that cannot be read is readable with large text", async ({
    page,
    stack,
  }) => {
    await withoutReadableApps(stack, async () => {
      await page.goto("/apps/octo-labs/app-5");
      await expectReadableAlert(page, "Couldn't load octo-labs/app-5");
    });
  });

  test("the alerts of the purge dialog are readable with large text", async ({ page, stack }) => {
    for (const number of [1, 2])
      await changeApp(stack, number, "visibility = 'hidden', hidden_at = now()");
    await page.goto("/settings/apps");
    const dialog = page.getByRole("alertdialog");
    const purge = async (app: string) => {
      await page.setViewportSize({ width: 1440, height: 900 });
      await page.getByRole("button", { name: `Purge data for octo-labs/${app}…` }).click();
      await dialog.getByRole("button", { name: "Purge data" }).press("Enter");
    };
    await page.route("**/purge", (route) => route.abort());
    await purge("app-1");
    await expectReadableAlert(page, "We couldn't confirm whether the purge finished.");
    await dialog.getByRole("button", { name: "Close" }).click();

    await page.unroute("**/purge");
    await changeApp(stack, 2, "visibility = 'visible', hidden_at = null");
    await purge("app-2");
    await expectReadableAlert(page, "This app was made visible in another tab");
  });

  for (const name of ["Status", "Sort by"]) {
    test(`the menu "${name}" shows its whole value with large text`, async ({ page }) => {
      await page.setViewportSize({ width: 375, height: 900 });
      await page.goto("/");
      await expectReadableValues(
        page,
        page.locator("button[role=combobox]").and(page.getByLabel(name)),
      );
    });
  }
});

test("the sync interval shows its whole value with large text", async ({ page }) => {
  // Nothing is saved: the worker of the other tests goes on as before.
  const stored = page.request.get("/api/v1/settings");
  const { data, meta } = (await (await stored).json()) as { data: object; meta: object };
  await page.route("**/api/v1/settings", async (route) => {
    if (route.request().method() === "GET") return route.fallback();
    const change = route.request().postDataJSON() as object;
    await route.fulfill({ json: { data: { ...data, ...change }, meta } });
  });
  await page.goto("/settings/sync");
  await expectReadableValues(page, page.getByRole("combobox"));
});

const LOOKS = THEMES.flatMap((theme) =>
  ["100%", "200%"].flatMap((size) =>
    [...WIDTHS, 767].map((width) => ({ theme, size, width, isPhone: width < 768 })),
  ),
);

/** Chooses each value. All of it shows with 200% text, and with normal text no value changes the height. */
async function expectReadableValues(page: Page, control: Locator) {
  await expect(control).toBeVisible();
  await control.click();
  const names = await page.getByRole("option").allTextContents();
  await page.keyboard.press("Escape");
  expect(names.length).toBeGreaterThan(1);
  for (const name of names) {
    await setTextSize(page, "100%");
    await page.setViewportSize({ width: 375, height: 900 });
    await control.click();
    await page.getByRole("option", { name, exact: true }).click();
    await expect(control).toHaveText(name);
    for (const { theme, size, width, isPhone } of LOOKS) {
      await setTheme(page, theme);
      await setTextSize(page, size);
      await page.setViewportSize({ width, height: 900 });
      // From 768 px on the status is a group of buttons.
      if (!(await control.isVisible())) continue;
      const where = `${name}, ${theme}, ${width} px, ${size}`;
      expect(await damagedWords(control), where).toEqual([]);
      expect(await isCut(control), where).toBe(false);
      // Firefox has 43.99998 for 44.
      const height = Math.round((await control.boundingBox())?.height ?? 0);
      // `density.control`: "lg" on phones and "md" on wide screens.
      if (size === "100%") expect(height, where).toBe(isPhone ? 44 : 36);
      else expect(height, where).toBeGreaterThanOrEqual(isPhone ? 88 : 72);
    }
  }
}

const isCut = (control: Locator) =>
  control.locator("[data-slot=select-value]").evaluate((value) => {
    const box = value.parentElement?.getBoundingClientRect();
    const { bottom } = value.getBoundingClientRect();
    return value.scrollWidth > value.clientWidth || !box || bottom > box.bottom;
  });
