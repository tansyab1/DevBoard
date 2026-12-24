import type { BrowserContext, Page } from "@playwright/test";
import type { RunningStack } from "./support/services";
import { signIn } from "./support/sign-in";
import { expect, test } from "./support/test";

// Each test signs in itself, because ending the shared session would sign out all other tests.
test.use({
  app: "signed-out",
  // Without these, Chromium has no back/forward cache. The browsers in the container take no such options.
  launchOptions: async ({ browserName }, provide) =>
    provide(
      browserName === "chromium"
        ? { channel: "chromium", ignoreDefaultArgs: ["--disable-back-forward-cache"] }
        : {},
    ),
});
/** A sign-in can have to wait a minute for the limit of the group `auth`. */
test.describe.configure({ timeout: 240_000 });

const ENDPOINT = "**/api/v1/session";
const LIMIT_WINDOW_MS = 61_000;
const SESSION_COOKIE = "__Host-devboard_session";

const menuButton = (page: Page) => page.getByRole("button", { name: /^Account menu for @/ });
const overview = (page: Page) => page.getByRole("heading", { level: 1, name: "Overview" });
const signInHeading = (page: Page) =>
  page.getByRole("heading", { level: 1, name: "Your whole portfolio, synced from git." });

/**
 * `signIn()` waits until one request is allowed again, but a sign-in is two. Firefox even shows an error of
 * its own for an answer 429 without a text, and in Chromium a change of any network of this machine can
 * interrupt it. After a whole minute both requests are allowed for certain.
 */
async function signInWhenAllowed(page: Page, stack: RunningStack) {
  try {
    await signIn(page, stack);
  } catch (error) {
    if (!/with 429|NS_ERROR_NET_ERROR_RESPONSE|interrupted by another/.test(String(error)))
      throw error;
    await page.waitForTimeout(LIMIT_WINDOW_MS);
    await signIn(page, stack);
  }
}
/**
 * Opens the menu, which also proves that the scripts of the page run. Chromium drops requests when any
 * network of this machine changes, those for scripts too, so a page without them loads again.
 */
async function openMenu(page: Page) {
  const item = page.getByRole("menuitem", { name: "Sign out" });
  await expect(async () => {
    try {
      await menuButton(page).click({ timeout: 5_000 });
      await expect(item).toBeVisible({ timeout: 5_000 });
    } catch (error) {
      await page.reload();
      throw error;
    }
  }).toPass({ timeout: 60_000 });
  return item;
}
const chooseSignOut = async (page: Page) => (await openMenu(page)).click();
/** The same can happen to this request. Then "Retry" is there, as for an owner. */
async function signOut(page: Page) {
  await chooseSignOut(page);
  const retry = page.getByRole("button", { name: "Retry" });
  await expect(signInHeading(page).or(retry)).toBeVisible();
  if (await retry.isVisible()) await retry.click();
}
async function expectSignInPage(page: Page) {
  await expect(signInHeading(page)).toBeVisible();
  expect(new URL(page.url()).pathname).toBe("/sign-in");
  await expect(menuButton(page)).toHaveCount(0);
  await expect(overview(page)).toHaveCount(0);
}
/** `page.goBack()` waits for an event that a page from the back/forward cache never sends. */
const travel = (page: Page, steps: -1 | 1) =>
  page.evaluate((delta) => void setTimeout(() => history.go(delta)), steps);
const sessionOf = async (context: BrowserContext) =>
  (await context.cookies()).find(({ name }) => name === SESSION_COOKIE);

/** Notes for every page of the context whether it came back from the back/forward cache. */
async function watchRestored(context: BrowserContext): Promise<string[]> {
  const restored: string[] = [];
  await context.exposeBinding("__restored", (_source, path: string) => void restored.push(path));
  await context.addInitScript(() => {
    window.addEventListener("pageshow", ({ persisted }) => {
      const tell = (globalThis as unknown as { __restored: (path: string) => void }).__restored;
      if (persisted) tell(location.pathname);
    });
  });
  return restored;
}

test("ends the session on the server and leaves by a full page load", async ({ page, stack }) => {
  await signInWhenAllowed(page, stack);
  await page.goto("/");
  await expect(overview(page)).toBeVisible();
  const old = await sessionOf(page.context());
  await page.evaluate(() => Object.assign(window, { memoryOfTheOwnerPage: true }));

  const answered = page.waitForResponse(ENDPOINT);
  await signOut(page);

  const answer = await answered;
  expect(answer.status()).toBe(204);
  expect(await answer.headerValue("clear-site-data")).toBe('"cache"');
  await expectSignInPage(page);
  expect(await page.evaluate(() => "memoryOfTheOwnerPage" in window)).toBe(false);
  expect(await sessionOf(page.context())).toBeUndefined();

  if (!old) throw new Error("There was no session.");
  await page.context().addCookies([old]);
  const status = await page.evaluate(
    async () => (await fetch("/api/v1/session", { method: "DELETE" })).status,
  );
  expect(status).toBe(401);
  await page.goto("/");
  await expectSignInPage(page);
});

test("Back shows nothing of the owner", async ({ page, stack }) => {
  const restored = await watchRestored(page.context());
  await signInWhenAllowed(page, stack);
  await page.goto("/");
  await expect(overview(page)).toBeVisible();
  await page.goto("/?second");
  await expect(overview(page)).toBeVisible();
  await openMenu(page);
  // While the session lives, "Back" works. A page from the cache loads again, which `restored` shows.
  await travel(page, -1);
  await expect(page).toHaveURL("/");
  await expect(overview(page)).toBeVisible();
  await openMenu(page);
  test.info().annotations.push({
    type: "back/forward cache",
    description: restored.length > 0 ? "used" : "not used by this browser for these pages",
  });
  await travel(page, 1);
  await expect(page).toHaveURL("/?second");
  await expect(overview(page)).toBeVisible();
  await signOut(page);
  await expectSignInPage(page);

  await page.evaluate(() => Object.assign(window, { isFirstSignInPage: true }));
  await travel(page, -1);
  // Another page than the one before, and not one of the owner.
  await expect
    .poll(() => page.evaluate(() => "isFirstSignInPage" in window).catch(() => true))
    .toBe(false);
  await expectSignInPage(page);
  await travel(page, 1);
  await expectSignInPage(page);
});

test("a page that an engine brings back from its cache asks the server again", async ({
  page,
  stack,
}) => {
  await signInWhenAllowed(page, stack);
  await page.goto("/");
  // The watch begins with the scripts of the page, and an open menu proves that they run.
  await openMenu(page);
  await page.context().clearCookies();

  const isHidden = await page.evaluate(() => {
    window.dispatchEvent(new PageTransitionEvent("pageshow", { persisted: true }));
    return getComputedStyle(document.body).display === "none";
  });

  expect(isHidden).toBe(true);
  await expectSignInPage(page);
});

test("another tab loses access at its next request", async ({ page, stack }) => {
  await signInWhenAllowed(page, stack);
  await page.goto("/");
  const [second, third] = [await page.context().newPage(), await page.context().newPage()];
  for (const tab of [second, third]) {
    await tab.goto(stack.appUrl);
    await openMenu(tab);
    await tab.keyboard.press("Escape");
  }

  await page.bringToFront();
  await signOut(page);
  await expectSignInPage(page);

  await second.bringToFront();
  await second.getByRole("link", { name: "Overview" }).click();
  await expectSignInPage(second);
  await third.bringToFront();
  await signOut(third);
  await expectSignInPage(third);
});

test("when the request fails, the owner stays signed in and can retry", async ({ page, stack }) => {
  await signInWhenAllowed(page, stack);
  await page.goto("/");
  await page.route(ENDPOINT, (route) => route.abort(), { times: 1 });

  await chooseSignOut(page);

  const text = "Couldn't confirm that you're signed out. Check your connection, then try again.";
  await expect(page.getByText(text)).toBeVisible();
  await expect(overview(page)).toBeVisible();
  expect(await sessionOf(page.context())).toBeDefined();

  await page.getByRole("button", { name: "Retry" }).click();
  await expectSignInPage(page);
  expect(await sessionOf(page.context())).toBeUndefined();
});

test("when only the answer is lost, Retry leads to the sign-in page", async ({ page, stack }) => {
  await signInWhenAllowed(page, stack);
  await page.goto("/");
  await page.route(
    ENDPOINT,
    async (route) => {
      expect((await route.fetch()).status()).toBe(204);
      await route.abort();
    },
    { times: 1 },
  );

  await chooseSignOut(page);
  await expect(page.getByText("Couldn't confirm that you're signed out.")).toBeVisible();
  await page.getByRole("button", { name: "Retry" }).click();

  await expectSignInPage(page);
});
