import type { BrowserContext, Page } from "@playwright/test";
import { withSteadyNavigation } from "./support/navigation";
import { forgetOwnerState, signIn } from "./support/sign-in";
import { expect, test } from "./support/test";
import { watchPolicy } from "./support/watch";

// Signs in itself, so that the stored session of all other tests is not needed here.
test.use({ app: "signed-out" });
/** Two sign-ins, and each can have to wait a minute for the limit of the group `auth`. */
test.describe.configure({ timeout: 300_000 });

const SESSION = "__Host-devboard_session";
const NOTICE = "__Host-devboard_signed_out";
const THEME = "__Host-devboard_theme";
const ADDRESS = "/sign-in?signedOut=all";

const overview = (page: Page) => page.getByRole("heading", { level: 1, name: "Overview" });
const signInHeading = (page: Page) =>
  page.getByRole("heading", { level: 1, name: "Your whole portfolio, synced from git." });
const notice = (page: Page) =>
  page.getByText("You're signed out everywhere. Every DevBoard session has ended.");
const cookieOf = async (context: BrowserContext, wanted: string) =>
  (await context.cookies()).find(({ name }) => name === wanted);

test("ends the session of a second browser, and the first one sees the notice", async ({
  page,
  browser,
  stack,
}) => {
  const other = await browser.newContext();
  const policy = await watchPolicy(other);
  await other.route("https://avatars.githubusercontent.com/**", (route) => route.abort());
  const otherPage = withSteadyNavigation(await other.newPage());
  for (const each of [page, otherPage]) {
    await signIn(each, stack);
    await each.goto("/");
    await expect(overview(each)).toBeVisible();
  }
  await page.context().addCookies([{ name: THEME, value: "dark", url: stack.appUrl }]);

  // The address alone claims nothing.
  await page.goto(ADDRESS);
  await expect(signInHeading(page)).toBeVisible();
  await expect(notice(page)).toHaveCount(0);

  // The button is T-154. The call and the way to the sign-in page are what it will do.
  await page.goto("/");
  await expect(overview(page)).toBeVisible();
  // The session that the other tests share ends too.
  forgetOwnerState(stack);
  const status = await page.evaluate(
    async () => (await fetch("/api/v1/sessions", { method: "DELETE" })).status,
  );
  expect(status).toBe(204);
  const now = Date.now() / 1_000;
  expect(await cookieOf(page.context(), SESSION)).toBeUndefined();
  expect(await cookieOf(page.context(), THEME)).toMatchObject({ value: "dark" });
  const set = await cookieOf(page.context(), NOTICE);
  expect(set).toMatchObject({ value: "all", httpOnly: true, secure: true, sameSite: "Lax" });
  expect(set?.expires).toBeGreaterThan(now);
  expect(set?.expires).toBeLessThanOrEqual(now + 61);

  await page.goto(ADDRESS);
  await expect(notice(page)).toHaveCount(1);
  await expect(notice(page)).toBeVisible();
  expect(await page.evaluate(() => document.cookie)).not.toContain(NOTICE);

  await otherPage.goto("/");
  await expect(signInHeading(otherPage)).toBeVisible();
  expect(new URL(otherPage.url()).pathname).toBe("/sign-in");
  await expect(notice(otherPage)).toHaveCount(0);
  // Only the browser that asked has the cookie, so this one cannot show the notice either.
  await otherPage.goto(ADDRESS);
  await expect(signInHeading(otherPage)).toBeVisible();
  await expect(notice(otherPage)).toHaveCount(0);

  // When the cookie has ended, a reload claims nothing any more.
  await page.context().clearCookies({ name: NOTICE });
  await page.reload();
  await expect(signInHeading(page)).toBeVisible();
  await expect(notice(page)).toHaveCount(0);

  await policy.check();
  await other.close();
});
