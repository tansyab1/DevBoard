import { execFile } from "node:child_process";
import { promisify } from "node:util";
import type { Page } from "@playwright/test";
import { answerVisits, removeApps, storeApps } from "./support/apps";
import { expect, test } from "./support/test";
import { expectNoOverflow } from "./support/widths";

test.use({ app: "signed-in" });
test.beforeEach(({ page }) => answerVisits(page));

const HEIGHT = 900;
/** Everything but the scripts and styles that load on demand. */
const isAsked = (url: string) => !url.includes("/_next/static/");

test.afterEach(({ stack }) => removeApps(stack));

const main = (page: Page) => page.getByRole("main");
const field = (page: Page) => main(page).getByRole("searchbox", { name: "Filter apps" });
const status = (page: Page, name: RegExp) =>
  main(page).getByRole("radiogroup", { name: "Status" }).getByRole("radio", { name });
const rows = (page: Page) => page.locator("tr[data-index]");
const search = (page: Page) => new URL(page.url()).search;
const said = (page: Page) => main(page).locator("[aria-live=polite]").filter({ hasText: "shown" });

/** Every text that the first list shows, also one that is there for one frame only. */
async function recordRows(page: Page) {
  await page.addInitScript(() => {
    const seen = new Set<string>();
    Object.assign(globalThis, { seenRows: seen });
    new MutationObserver(() => {
      for (const row of document.querySelectorAll("tr[data-app]"))
        seen.add(row.querySelector("th, td")?.textContent ?? "");
    }).observe(document, { childList: true, subtree: true });
  });
  return () =>
    page.evaluate(() => [...(globalThis as unknown as { seenRows: Set<string> }).seenRows]);
}

test("the address decides from the first paint on, and no other row shows", async ({
  page,
  stack,
}) => {
  await storeApps(stack, 60);
  const seen = await recordRows(page);
  await page.goto("/?sort=name&q=app-5");
  await expect(rows(page)).toHaveCount(9);
  await expect(field(page)).toHaveValue("app-5");
  const names = await seen();
  expect(names.length).toBeGreaterThan(0);
  expect(names.filter((name) => !name.includes("app-5"))).toEqual([]);

  // Only the names, because the scripts add the exact time to each row a moment later.
  const shown = rows(page).locator("[data-slot=app-link]");
  const before = await shown.allInnerTexts();
  expect(before).toHaveLength(9);
  await page.reload();
  await expect(shown).toHaveText(before);
});

test("an address of anybody shows the overview with the defaults", async ({ page, stack }) => {
  await storeApps(stack, 12);
  for (const address of [
    "?sort=foo&status=bar",
    "?sort=name&sort=activity&status=idea&status=building&q=a&q=b",
    `?q=${"x".repeat(4_000)}`,
    "?q=%E0%A4%A&status=%",
  ]) {
    const answer = await page.goto(`/${address}`);
    expect(answer?.status(), address.slice(0, 40)).toBe(200);
    await expect(rows(page), address.slice(0, 40)).toHaveCount(12);
    await expect(field(page)).toHaveValue("");
    await expect(status(page, /^All/)).toBeChecked();
  }
  await page.goto(`/?q=${encodeURIComponent("<img src=x onerror=alert(1)>")}`);
  await expect(main(page).getByText('No apps match "<img src=x onerror=alert(1)>".')).toBeVisible();
});

test("typing asks the server for nothing, and no log and no event holds the text", async ({
  page,
  stack,
}) => {
  await storeApps(stack, 60);
  // The page reports each visit once, some time after the table shows. That is not the work of a key.
  const visit = page.waitForResponse(/\/api\/v1\/usage-events$/);
  await page.goto("/", { waitUntil: "networkidle" });
  await visit;
  const sent: string[] = [];
  page.on("request", (request) => {
    sent.push(`${request.url()} ${request.postData() ?? ""}`);
  });
  await field(page).pressSequentially("quokkasecret", { delay: 60 });
  await expect(main(page).getByText('No apps match "quokkasecret".')).toBeVisible();
  await expect.poll(() => search(page)).toBe("?q=quokkasecret");
  await field(page).fill("app-1");
  await status(page, /^All/).focus();
  await expect.poll(() => search(page)).toBe("?q=app-1");
  await page.waitForLoadState("networkidle");
  expect(sent.filter(isAsked)).toEqual([]);
  expect(sent.filter((each) => each.includes("quokka"))).toEqual([]);

  // A new visit does send the address. The proxy has no access log (Caddyfile), so the app is left.
  await page.goto("/?q=quokkareload");
  await expect(main(page).getByText('No apps match "quokkareload".')).toBeVisible();
  const { stdout, stderr } = await promisify(execFile)("docker", ["logs", stack.containers.web]);
  expect(stdout + stderr).not.toBe("");
  expect(stdout + stderr).not.toContain("quokka");
});

test("Back and Forward follow each choice, and a link to the overview resets it", async ({
  page,
  stack,
}) => {
  await storeApps(stack, 40);
  await page.setViewportSize({ width: 1440, height: HEIGHT });
  await page.goto("/");
  await expect(rows(page)).toHaveCount(40);
  await field(page).fill("app-1");
  await main(page).getByRole("columnheader", { name: "App" }).getByRole("button").click();
  await expect.poll(() => search(page)).toBe("?sort=name&q=app-1");
  const sorted = await rows(page).allInnerTexts();
  expect(sorted.length).toBeGreaterThan(3);

  await page.goBack();
  await expect.poll(() => search(page)).toBe("?q=app-1");
  await expect(field(page)).toHaveValue("app-1");
  expect(await rows(page).allInnerTexts()).not.toEqual(sorted);
  await page.goForward();
  await expect.poll(() => rows(page).allInnerTexts()).toEqual(sorted);

  await page.getByRole("link", { name: "Overview" }).first().click();
  await expect.poll(() => search(page)).toBe("");
  await expect(rows(page)).toHaveCount(40);
  await expect(field(page)).toHaveValue("");
});

test("more than 100 apps before the search and few after it: the field and the view stay", async ({
  page,
  stack,
}) => {
  await storeApps(stack, 200);
  await page.setViewportSize({ width: 1024, height: HEIGHT });
  await page.goto("/");
  await expect(main(page).getByText("200 apps", { exact: true })).toBeVisible();
  await expect.poll(() => rows(page).count()).toBeLessThan(200);

  await field(page).pressSequentially("app-19");
  await expect(rows(page)).toHaveCount(9);
  await expect(field(page)).toBeFocused();
  await expect(field(page)).toBeInViewport();
  await expect(said(page)).toHaveText("9 apps shown");

  await field(page).fill("");
  await expect.poll(() => rows(page).count()).toBeGreaterThan(15);
  await expect(field(page)).toBeFocused();
  await expect(said(page)).toHaveText("200 apps shown");

  // From far down: the field has scrolled away, and the owner goes back to it with the keyboard.
  await page.evaluate(() => window.scrollTo({ top: 6_000, behavior: "instant" }));
  await field(page).focus();
  await page.keyboard.type("app-198");
  await expect(rows(page)).toHaveCount(1);
  await expect(rows(page).first()).toBeInViewport();
  await expect(field(page)).toBeInViewport();
});

test("no match: Clear search empties the field and the address, and keeps the focus", async ({
  page,
  stack,
}) => {
  await storeApps(stack, 12);
  await page.goto("/?q=zzz");
  await expect(main(page).getByText('No apps match "zzz".')).toBeVisible();
  await main(page).getByRole("button", { name: "Clear search" }).last().press("Enter");
  await expect(rows(page)).toHaveCount(12);
  await expect(field(page)).toBeFocused();
  await expect(field(page)).toHaveValue("");
  expect(search(page)).toBe("");
});

test("one line, two or three, and stacked: the toolbar fits at every width", async ({
  page,
  stack,
}) => {
  await storeApps(stack, 200);
  await page.goto("/");
  await expect(status(page, /^All \(200\)/)).toBeVisible();
  await expectNoOverflow(page);
  const toolbar = field(page).locator("xpath=ancestor::div[contains(@class,'flex-wrap')]");
  for (const [width, height] of [
    // ux-spec.md S2, with controls of 36 px instead of 32.
    [320, 252],
    [768, 124],
    [1024, 124],
    [1439, 80],
    [1440, 80],
  ] as const) {
    await page.setViewportSize({ width, height: HEIGHT });
    const box = await toolbar.boundingBox();
    expect(box?.height, `at ${width} px`).toBeLessThanOrEqual(height);
  }
});

test("the field shows one clear button, also where the browser has its own", async ({
  page,
  stack,
}) => {
  await storeApps(stack, 1);
  await page.goto("/?q=a");
  await expect(main(page).getByRole("button", { name: "Clear search" }).first()).toBeVisible();
  const box = await field(page).boundingBox();
  if (!box) throw new Error("The field does not show.");
  // Between the text and our own button. No script can read the style of the part that the browser draws.
  const clip = { x: box.x + box.width - 76, y: box.y + 4, width: 40, height: box.height - 8 };
  const asSearch = await page.screenshot({ clip });
  await field(page).evaluate((input: HTMLInputElement) => (input.type = "text"));
  expect(asSearch.equals(await page.screenshot({ clip }))).toBe(true);
});

/** A name in the part with the menu of "Sort by". */
const MENU_CODE = "select-scroll-up-button";

test("Sort by works before its menu is there, and the menu opens with the first click", async ({
  page,
  stack,
}) => {
  await storeApps(stack, 12);
  const { promise: released, resolve: release } = Promise.withResolvers<undefined>();
  const asked = Promise.withResolvers<undefined>();
  await page.route("**/_next/static/chunks/*.js", async (route) => {
    const answer = await route.fetch();
    if ((await answer.text()).includes(MENU_CODE)) {
      asked.resolve(undefined);
      await released;
    }
    await route.fulfill({ response: answer }).catch(() => undefined);
  });
  await page.goto("/");
  await asked.promise;
  const sort = main(page).getByRole("combobox", { name: "Sort by" });
  const before = await sort.boundingBox();
  await sort.selectOption("Name");
  await expect.poll(() => search(page)).toBe("?sort=name");
  await sort.focus();
  release(undefined);
  await page.waitForLoadState("networkidle");
  await expect(sort).toBeFocused();
  expect(await sort.evaluate(({ tagName }) => tagName)).toBe("SELECT");

  await field(page).focus();
  await expect.poll(() => sort.evaluate(({ tagName }) => tagName)).toBe("BUTTON");
  await expect(field(page)).toBeFocused();
  await expect(sort).toHaveText("Name");
  // Nothing moves.
  expect(await sort.boundingBox()).toEqual(before);
  await sort.click();
  await page.getByRole("option", { name: "Last activity" }).click();
  await expect.poll(() => search(page)).toBe("?sort=activity");
  await expect(sort).toBeFocused();
  await page.keyboard.press("Enter");
  await expect(page.getByRole("option", { name: "Last activity" })).toBeFocused();
});

test("Sort by works when its menu never loads", async ({ page, stack }) => {
  await storeApps(stack, 12);
  const refused = Promise.withResolvers<undefined>();
  await page.route("**/_next/static/chunks/*.js", async (route) => {
    const answer = await route.fetch();
    if (!(await answer.text()).includes(MENU_CODE)) return route.fulfill({ response: answer });
    await route.abort();
    refused.resolve(undefined);
  });
  await page.goto("/");
  await refused.promise;
  const sort = main(page).getByRole("combobox", { name: "Sort by" });
  await sort.selectOption("Name");
  await expect.poll(() => search(page)).toBe("?sort=name");
  await page.goBack();
  await expect(sort).toHaveValue("attention");
});
