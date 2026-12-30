import type { Page } from "@playwright/test";
import { changeInstallation, checkUntil, installApp, startWithoutApp } from "./support/connection";
import { expect, test } from "./support/test";

/* The states come the real way: GitHub changes, DevBoard checks, and the worker stores what it found. */
test.use({ app: "signed-in" });
test.beforeEach(({ page, github }) => startWithoutApp(page, github));
test.afterEach(async ({ page, context, github }) => {
  // One test ends without a session.
  if ((await context.cookies()).length > 0) await startWithoutApp(page, github);
  await installApp(github);
});

const READ = { metadata: "read", contents: "read", issues: "read", pull_requests: "read" };
const NOT_FINISHED =
  "The GitHub App installation didn't finish. Retry, or install it from GitHub and return here.";
const SUSPENDED = "The GitHub App is suspended on GitHub, so DevBoard can't sync. Your data stays.";
const TOO_MUCH = /^DevBoard's GitHub App has more access than it needs\./;

const status = (page: Page) => page.getByRole("main").getByRole("status");
const heading = (page: Page, name: string) => page.getByRole("heading", { level: 2, name });
const button = (page: Page, name: string) => page.getByRole("button", { name });
async function expectScope(page: Page) {
  await expect(heading(page, "Choose repositories")).toBeFocused({ timeout: 40_000 });
  await expect(page).toHaveURL(/\/onboarding\?step=scope$/);
}

test("from the first visit to Scope by keyboard alone, and Back does not lead on again", async ({
  page,
  github,
}) => {
  await page.goto("/onboarding");
  await expect(heading(page, "Connect GitHub")).toBeVisible();
  // It is there before its first text, or that one would not be announced.
  await expect(status(page)).toHaveCount(1);
  await expect(status(page)).toBeEmpty();
  await expect(page).toHaveTitle("Connect GitHub · Set up DevBoard · DevBoard");
  const link = page.getByRole("link", { name: "Install GitHub App (read-only) (opens GitHub)" });
  await expect(link).toHaveAttribute("href", /\/apps\/[^/]+\/installations\/new$/);

  // The owner comes back without an installation.
  await page.goto("/github/setup");
  await expect(status(page)).toHaveText(NOT_FINISHED);
  // The address of the return is used up, so an old one tells nothing about an installation.
  await expect(page).toHaveURL(/\/onboarding$/);
  await page.reload();
  await expect(link).toBeVisible();
  await expect(status(page)).toBeEmpty();

  await page.goto("/github/setup");
  await expect(status(page)).toHaveText(NOT_FINISHED);

  await installApp(github);
  await button(page, "Retry").focus();
  await page.keyboard.press("Enter");
  await expectScope(page);

  await page.goBack();
  await expect(heading(page, "Connect GitHub")).toBeFocused();
  await expect(status(page)).toHaveText("GitHub App installed");
  // Longer than the page needs to ask the server again.
  await page.waitForTimeout(3_000);
  await expect(page).toHaveURL(/\/onboarding$/);
  await page.reload();
  await expect(status(page)).toHaveText("GitHub App installed");

  await button(page, "Continue").focus();
  await page.keyboard.press("Enter");
  await expectScope(page);
});

test("goes on to Scope when the check had ended before the page came, and Back waits", async ({
  page,
  github,
}) => {
  await installApp(github);
  await checkUntil(page, "connected");
  await page.goto("/github/setup");
  await expectScope(page);

  await page.goBack();
  for (const again of [() => Promise.resolve(), () => page.reload()]) {
    await again();
    await expect(status(page)).toHaveText("GitHub App installed");
    await page.waitForTimeout(3_000);
    await expect(page).toHaveURL(/\/onboarding$/);
  }
});

test("a tab that stayed open goes on when the installation ends in another one", async ({
  page,
  context,
  github,
}) => {
  await page.goto("/onboarding");
  await expect(heading(page, "Connect GitHub")).toBeVisible();
  await installApp(github);

  const other = await context.newPage();
  await other.goto("/github/setup");

  await expect(other.getByRole("heading", { level: 1, name: "Set up DevBoard" })).toBeVisible();
  await expectScope(page);
  await other.close();
});

test("suspended, too much access and correct again, each while the page is open", async ({
  page,
  context,
  github,
}) => {
  await installApp(github);
  await changeInstallation(github, { suspended: true });
  await page.goto("/onboarding");
  await page.getByRole("link", { name: /^Install GitHub App/ }).focus();
  const other = await context.newPage();
  await other.goto("/github/setup");
  await expect(status(page)).toContainText(SUSPENDED);
  // The link that had the focus is gone.
  await expect(heading(page, "Connect GitHub")).toBeFocused();
  await other.close();
  const settings = page.getByRole("link", { name: "Open GitHub App settings (opens GitHub)" });
  await expect(settings).toHaveAttribute("href", /\/settings\/installations\/\d+$/);

  const permissions = { ...READ, contents: "write" };
  await changeInstallation(github, { suspended: false, permissions });
  await button(page, "Check again").click();
  await expect(status(page).getByText(TOO_MUCH)).toBeVisible();
  await expect(settings).toHaveAttribute("href", /\/settings\/apps\/[^/]+$/);
  await expect(button(page, "Check again")).toBeFocused();

  // Nothing has changed, so the wait ends by itself.
  await button(page, "Check again").click();
  await expect(status(page)).toContainText("Checking the installation…");
  await expect(button(page, "Check again")).toHaveAttribute("aria-busy", "true");
  await expect(button(page, "Check again")).not.toHaveAttribute("aria-busy", { timeout: 30_000 });
  await expect(status(page).getByText(TOO_MUCH)).toBeVisible();

  await changeInstallation(github, { permissions: READ });
  await button(page, "Check again").click();
  await expectScope(page);
});

test("a check that GitHub does not answer ends, and the next one finds the App", async ({
  page,
  github,
}) => {
  await installApp(github);
  await github.send("addFault", {
    match: { kind: "installation_list" },
    effect: { type: "answer", status: 500 },
  });
  await page.goto("/github/setup");
  await expect(status(page)).toHaveText("Checking the installation…");

  const failure = "Couldn't check the GitHub connection.";
  await expect(status(page)).toHaveText(failure, { timeout: 45_000 });
  await expect(button(page, "Check again")).not.toHaveAttribute("aria-busy");
  await github.send("clearFaults");
  await button(page, "Check again").click();
  await expectScope(page);
});

test("an ended session leads to the sign-in, and the page asks no more", async ({ page }) => {
  await page.goto("/onboarding");
  await expect(heading(page, "Connect GitHub")).toBeVisible();
  await page.context().clearCookies();

  await expect(page).toHaveURL(/\/sign-in$/, { timeout: 30_000 });
  const asked: string[] = [];
  page.on("request", (request) => asked.push(request.url()));
  await page.waitForTimeout(12_000);
  expect(asked.filter((url) => url.includes("/github-connection"))).toEqual([]);
});
