import type { Page } from "@playwright/test";
import { answerVisits, removeApps, storeApps } from "./support/apps";
import { expect, test } from "./support/test";

test.use({ app: "signed-in" });
test.beforeEach(({ page }) => answerVisits(page));
test.afterEach(({ stack }) => removeApps(stack));

const row = (page: Page, index: number) =>
  page.getByRole("main").locator(`tr[data-index="${index}"]`);
const nameLink = (page: Page, name: string) =>
  page.getByRole("main").getByRole("link", { name: new RegExp(`^${name} `) });
const nameAt = async (page: Page, index: number) =>
  (await row(page, index).locator("[data-slot=app-link]").innerText()).split(/\s/)[0] ?? "";
const actions = (page: Page, name: string) =>
  page.getByRole("button", { name: `Actions for octo-labs/${name}`, exact: true });
const toastText = (page: Page, text: string | RegExp) =>
  page.getByRole("region", { name: "Notifications" }).getByText(text);

/** The answer to the next request that makes an app `visibility`. A reload before it would end the request. */
const stored = (page: Page, visibility: "visible" | "hidden") =>
  page.waitForResponse(
    (answer) =>
      answer.request().method() === "PATCH" &&
      answer.request().postData() === JSON.stringify({ visibility }) &&
      answer.ok(),
  );

/** The index of the row in the middle of the window. */
const middle = (page: Page) =>
  page.evaluate(() =>
    Number(
      document
        .elementFromPoint(window.innerWidth / 2, window.innerHeight / 2)
        ?.closest<HTMLElement>("tr[data-index]")?.dataset.index ?? -1,
    ),
  );

async function open(page: Page, stack: Parameters<typeof storeApps>[0], count: number) {
  await storeApps(stack, count);
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto("/", { waitUntil: "networkidle" });
  await expect(page.getByRole("main").getByText(`${count} apps`, { exact: true })).toBeVisible();
}

for (const width of [768, 1440])
  test(`hide and Undo by keyboard alone at ${width} px, and both last`, async ({ page, stack }) => {
    await open(page, stack, 12);
    await page.setViewportSize({ width, height: 900 });
    const [name, next] = [await nameAt(page, 2), await nameAt(page, 3)];

    await actions(page, name).focus();
    await page.keyboard.press("Enter");
    await expect(page.getByRole("menuitem").first()).toBeFocused();
    await page.keyboard.press("End");
    await expect(page.getByRole("menuitem", { name: "Hide app" })).toBeFocused();
    await page.keyboard.press("Enter");

    await expect(nameLink(page, name)).toHaveCount(0);
    await expect(nameLink(page, next)).toBeFocused();
    await expect(page.getByRole("main").getByText("11 apps", { exact: true })).toBeVisible();
    await expect(
      toastText(page, `octo-labs/${name} hidden. It won't sync until you unhide it.`),
    ).toBeVisible();

    await page.keyboard.press("Alt+t");
    await page.keyboard.press("Tab");
    await expect(page.getByRole("button", { name: "Undo" })).toBeFocused();
    const isBack = stored(page, "visible");
    await page.keyboard.press("Enter");

    await expect(nameLink(page, name)).toBeFocused();
    await expect(nameLink(page, name)).toBeInViewport();
    expect(await nameAt(page, 2)).toBe(name);
    await expect(toastText(page, `octo-labs/${name} restored.`)).toBeVisible();
    await isBack;
    await page.reload();
    await expect(nameLink(page, name)).toBeVisible();

    const isHidden = stored(page, "hidden");
    await actions(page, name).click();
    await page.getByRole("menuitem", { name: "Hide app" }).click();
    await expect(nameLink(page, name)).toHaveCount(0);
    await isHidden;
    await page.reload();
    await expect(nameLink(page, next)).toBeVisible();
    await expect(nameLink(page, name)).toHaveCount(0);
  });

test("a hide that fails brings the app back, and Retry hides it", async ({ page, stack }) => {
  await open(page, stack, 12);
  const name = await nameAt(page, 2);
  await page.route("**/api/v1/apps/*", (route) => route.abort());
  await actions(page, name).click();
  await page.getByRole("menuitem", { name: "Hide app" }).click();

  await expect(toastText(page, `Couldn't hide octo-labs/${name}.`)).toBeVisible();
  expect(await nameAt(page, 2)).toBe(name);
  await page.unrouteAll();
  await page.getByRole("button", { name: "Retry" }).click();
  await expect(nameLink(page, name)).toHaveCount(0);
  await expect(toastText(page, /hidden\./).last()).toBeVisible();
});

test("Undo after the session has ended leads to the sign-in page", async ({
  page,
  stack,
  context,
}) => {
  await open(page, stack, 12);
  const name = await nameAt(page, 2);
  // It would lead there too.
  const listAgain = page.waitForResponse(
    (answer) => new URL(answer.url()).pathname === "/api/v1/apps",
  );
  await actions(page, name).click();
  await page.getByRole("menuitem", { name: "Hide app" }).click();
  await listAgain;
  await page.waitForLoadState("networkidle");
  await context.clearCookies();

  await page.getByRole("button", { name: "Undo" }).click();

  await expect(page).toHaveURL(/\/sign-in/);
});

test("in a list of 200, the open menu stays while the page scrolls, and Undo finds the row", async ({
  page,
  stack,
}) => {
  await open(page, stack, 200);
  await expect(page.locator("tbody[data-rows=window]")).toBeVisible();
  await page.evaluate(() => window.scrollTo({ top: 5_000, behavior: "instant" }));
  await expect.poll(() => middle(page)).toBeGreaterThan(30);
  const index = await middle(page);
  const [name, next] = [await nameAt(page, index), await nameAt(page, index + 1)];
  await actions(page, name).click();
  await expect(page.getByRole("menu")).toBeVisible();

  await page.evaluate(() => window.scrollBy({ top: 4_000, behavior: "instant" }));
  await expect.poll(() => middle(page)).toBeGreaterThan(index + 30);
  await expect(page.getByRole("menuitem", { name: "Hide app" })).toBeAttached();
  await page.getByRole("menuitem", { name: "Hide app" }).focus();
  await page.keyboard.press("Enter");

  await expect(nameLink(page, next)).toBeFocused();
  await expect(nameLink(page, name)).toHaveCount(0);
  await expect(page.getByRole("table")).toHaveAttribute("aria-rowcount", "200");
  await page.evaluate(() => window.scrollTo({ top: 0, behavior: "instant" }));
  await page.getByRole("button", { name: "Undo" }).click();
  await expect(nameLink(page, name)).toBeFocused();
  await expect(nameLink(page, name)).toBeInViewport();
});
