import type { Page, Request } from "@playwright/test";
import { setTheme, THEMES } from "@/tests/e2e/support/theme";
import { expect, test } from "@/tests/e2e/support/test";
import { expectNoOverflow } from "@/tests/e2e/support/widths";
import { expectNoAxeViolations } from "./support/axe";

test.use({ app: "signed-in" });

/** accessibility.md §2. */
const TOUCH_TARGET = 44;
const PAGES = ["sync", "apps", "appearance", "account"] as const;

const RESET = "2026-12-23T07:00:00Z";
const PAUSED = {
  ...{ resource: "rest", limit: 15_000, used: 7_500, share: 0.5, resetAt: RESET },
};
/** The longest texts of the page. The stack has no use of the limit of its own. */
async function answerWith(page: Page, budget: object) {
  const meta = { serverTime: "2026-12-23T06:05:00Z" };
  await page.route("**/api/v1/rate-limits", (route) =>
    route.fulfill({ json: { data: budget, meta } }),
  );
}
const paused = { state: "paused", tighter: PAUSED, limits: [PAUSED], resumesAt: RESET };
const unavailable = { state: "unavailable", tighter: null, limits: [], resumesAt: null };

for (const name of PAGES) {
  test(`${name}: no axe finding in both themes, and no width overflows`, async ({ page }) => {
    await answerWith(page, paused);
    await page.goto(`/settings/${name}`);
    if (name === "sync") {
      await expect(page.getByText("Resumes at 14:00.")).toBeVisible();
      await expect(page.getByRole("combobox", { name: "Sync interval" })).toBeVisible();
    }

    for (const theme of THEMES) {
      await setTheme(page, theme);
      await expectNoAxeViolations(page);
    }
    await expectNoOverflow(page);
  });
}

test("the navigation marks the open page, and the keyboard moves between pages", async ({
  page,
}) => {
  await page.goto("/settings");
  await expect(page).toHaveURL(/\/settings\/sync$/);
  const nav = page.getByRole("navigation", { name: "Settings" });
  await expect(nav.getByRole("link", { name: "Sync" })).toHaveAttribute("aria-current", "page");

  const link = nav.getByRole("link", { name: "Appearance" });
  await link.focus();
  await page.keyboard.press("Enter");

  await expect(page.getByRole("heading", { level: 2, name: "Appearance" })).toBeVisible();
  await expect(link).toHaveAttribute("aria-current", "page");
  await expect(link).toBeFocused();
  await expect(page).toHaveTitle("Appearance · Settings · DevBoard");
});

/** The tests share one instance, so each one sets the interval that it starts from. */
async function openWithInterval(page: Page, minutes: 5 | 10 | 15) {
  await page.goto("/settings/appearance");
  const status = await page.evaluate(async (syncIntervalMinutes) => {
    const init = {
      method: "PATCH",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ syncIntervalMinutes }),
    };
    return (await fetch("/api/v1/settings", init)).status;
  }, minutes);
  expect(status).toBe(200);
  await page.goto("/settings/sync");
  const interval = page.getByRole("combobox", { name: "Sync interval" });
  await expect(interval).toHaveText(`${minutes} minutes`);
  return interval;
}
const toastOf = (page: Page) => page.locator("[data-removed=false] [data-slot=toast]");

test("the interval: keyboard alone, saved at once, also after a reload", async ({ page }) => {
  const interval = await openWithInterval(page, 15);

  await interval.focus();
  await page.keyboard.press("Enter");
  await expect(page.getByRole("option", { name: "15 minutes" })).toBeFocused();
  await expectNoAxeViolations(page, { include: '[role="listbox"]' });
  await page.keyboard.press("ArrowUp");
  await page.keyboard.press("Enter");

  await expect(toastOf(page)).toContainText("Sync interval saved.");
  await expect(interval).toBeFocused();
  await expect(interval).toHaveText("10 minutes");
  await page.reload();
  await expect(interval).toHaveText("10 minutes");
});

test("a save that fails: the old value, the message and Retry, in both themes", async ({
  page,
}) => {
  const interval = await openWithInterval(page, 15);
  const isPatch = (request: Request) => request.method() === "PATCH";
  await page.route("**/api/v1/settings", (route) =>
    isPatch(route.request()) ? route.abort() : route.fallback(),
  );
  await interval.click();
  await page.getByRole("option", { name: "5 minutes", exact: true }).click();

  await expect(toastOf(page)).toContainText("Couldn't save the sync interval.");
  await expect(toastOf(page).getByRole("button", { name: "Retry" })).toBeVisible();
  await expect(interval).toHaveText("15 minutes");
  for (const theme of THEMES) {
    await setTheme(page, theme);
    await expectNoAxeViolations(page);
  }

  // The answer comes long before the first message has left.
  await page.unroute("**/api/v1/settings");
  await interval.click();
  await page.getByRole("option", { name: "10 minutes" }).click();
  await expect(page.getByText("Sync interval saved.")).toBeVisible();
  await expect(page.locator("[data-slot=toast]")).toHaveCount(1);
  await expect(toastOf(page)).toContainText("Sync interval saved.");
  await expect(interval).toHaveText("10 minutes");
});

test("a session that has ended leads to the sign-in page, without a notice", async ({ page }) => {
  const interval = await openWithInterval(page, 15);
  await page.context().clearCookies();

  await interval.click();
  await page.getByRole("option", { name: "5 minutes", exact: true }).click();

  await expect(page).toHaveURL(/\/sign-in$/);
  await expect(page.getByRole("heading", { level: 1, name: "Your whole portfolio" })).toBeVisible();
  await expect(page.getByText("signed out")).toHaveCount(0);
});

test("forced colours: the mark at 50% can be seen beside the bar and inside it", async ({
  page,
}) => {
  await page.emulateMedia({ forcedColors: "active", colorScheme: "light" });
  for (const share of [0.2, 0.5]) {
    const tighter = { ...PAUSED, share, used: share * PAUSED.limit };
    await answerWith(page, { state: "normal", tighter, limits: [tighter], resumesAt: null });
    await page.goto("/settings/sync");
    const mark = page.locator("[data-slot=progress-cap]");
    await expect(mark).toBeVisible();

    const colours = await mark.evaluate((element) => {
      const { backgroundColor, borderLeftColor } = getComputedStyle(element);
      return { line: backgroundColor, edge: borderLeftColor };
    });

    expect(colours).toEqual({ line: "rgb(0, 0, 0)", edge: "rgb(255, 255, 255)" });
  }
});

test("the theme and the density stay after a reload", async ({ page }) => {
  await page.context().clearCookies({ name: /theme|density/ });
  await page.goto("/settings/appearance");
  const root = page.locator("html");

  await page.getByRole("radio", { name: "Dark" }).click();
  await expect(root).toHaveClass("dark");
  await page.getByRole("radio", { name: "Comfortable" }).click();
  await expect(root).toHaveAttribute("data-density", "comfortable");
  await page.reload();

  await expect(root).toHaveClass("dark");
  await expect(root).toHaveAttribute("data-density", "comfortable");
  await expect(page.getByRole("radio", { name: "Dark" })).toBeChecked();
  await expect(page.getByRole("radio", { name: "Comfortable" })).toBeChecked();
});

test("on a phone every control is 44 px high", async ({ page }) => {
  await answerWith(page, unavailable);
  await page.setViewportSize({ width: 320, height: 900 });
  await page.goto("/settings/sync");
  const targets = [
    page.getByRole("combobox", { name: "Sync interval" }),
    page.getByRole("button", { name: "Try again" }),
    ...["Sync", "Apps", "Appearance", "Account"].map((name) =>
      page.getByRole("navigation", { name: "Settings" }).getByRole("link", { name }),
    ),
  ];
  for (const target of targets) {
    await expect(target).toBeVisible();
    expect((await target.boundingBox())?.height).toBeGreaterThanOrEqual(TOUCH_TARGET);
  }
});
