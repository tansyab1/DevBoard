import type { Page } from "@playwright/test";
import { checkUntil, installApp, startWithoutApp } from "@/tests/e2e/support/connection";
import type { GithubControl } from "@/tests/e2e/support/github";
import { setTheme, THEMES } from "@/tests/e2e/support/theme";
import { expect, test } from "@/tests/e2e/support/test";
import { expectNoOverflow } from "@/tests/e2e/support/widths";
import { expectNoAxeViolations } from "./support/axe";
import { expectTextInside } from "./support/text-inside";

test.use({ app: "signed-in" });
test.beforeEach(({ page, github }) => startWithoutApp(page, github));
test.afterEach(async ({ page, github }) => {
  await page.unrouteAll({ behavior: "ignoreErrors" });
  await startWithoutApp(page, github);
  await installApp(github);
});

/** accessibility.md §2. */
const TOUCH_TARGET = 44;
const REGISTRATION = "https://github.com/settings/apps/devboard-octo";
const INSTALLATION = "https://github.com/settings/installations/42";
const FAILED = { lastSyncError: "connection_error" };

/** What the API answers, and a text that the page then shows. */
const STATES = {
  "first-visit": [{}, "Install GitHub App (read-only)"],
  checking: [{ status: "checking" }, "Checking the installation…"],
  "not-finished": [{}, "installation didn't finish"],
  suspended: [{ status: "suspended", manageUrl: INSTALLATION }, "is suspended on GitHub"],
  "too-much-access": [
    { status: "excess_permissions", manageUrl: REGISTRATION },
    "more access than it needs",
  ],
  connected: [{ status: "connected", manageUrl: INSTALLATION }, "GitHub App installed"],
  "sync-error": [
    { status: "connected", manageUrl: REGISTRATION, ...FAILED },
    "couldn't connect to GitHub",
  ],
  "sync-error-uninstalled": [FAILED, "couldn't connect to GitHub"],
  "not-checked": [{ status: "suspended", manageUrl: INSTALLATION }, "Couldn't check"],
} as const;
type State = keyof typeof STATES;

/** Opens the page of an instance without an installation. Its first answer brings the state. */
async function open(page: Page, github: GithubControl, name: State) {
  const [change, text] = STATES[name];
  if (name === "connected") {
    // As a change it would lead on to Scope at once.
    await installApp(github);
    await checkUntil(page, "connected");
  }
  const data = {
    ...{ status: "not_installed", repositorySelection: null, grantedCount: 0, permissions: [] },
    ...{ installUrl: "https://github.com/apps/devboard-octo/installations/new", manageUrl: null },
    ...{ lastSyncError: null, ...change },
  };
  const meta = { serverTime: "2026-12-29T06:05:00Z" };
  await page.route("**/api/v1/github-connection", (route) =>
    route.fulfill({ json: { data, meta } }),
  );
  await page.route("**/api/v1/github-connection/checks", (route) => route.abort());
  await page.goto(name === "not-finished" ? "/onboarding?step=connect" : "/onboarding");
  if (name === "not-checked") await page.getByRole("button", { name: "Check again" }).click();
  await expect(page.getByRole("main").getByText(text).first()).toBeVisible();
}

for (const name of Object.keys(STATES) as State[]) {
  test(`${name}: no axe finding in both themes, and nothing overflows`, async ({
    page,
    github,
  }) => {
    await open(page, github, name);
    for (const theme of THEMES) {
      await setTheme(page, theme);
      await expectNoAxeViolations(page);
    }

    await page.getByRole("button", { name: "Why these permissions?" }).click();
    await expectNoAxeViolations(page);
    await expectNoOverflow(page);
    // 200% text (WCAG 1.4.4), also on the smallest screen.
    await page.evaluate(() => (document.documentElement.style.fontSize = "200%"));
    await expectNoOverflow(page);
    await page.setViewportSize({ width: 320, height: 640 });
    await expectTextInside(page);
  });
}

test("the keyboard reaches each control in the order of the page, on a phone too", async ({
  page,
  github,
}) => {
  await page.setViewportSize({ width: 320, height: 640 });
  await open(page, github, "not-finished");
  const why = page.getByRole("button", { name: "Why these permissions?" });
  const actions = [
    page.getByRole("link", { name: /^Install GitHub App/ }),
    page.getByRole("button", { name: "Retry" }),
  ];
  for (const control of [why, ...actions]) {
    await page.keyboard.press("Tab");
    await expect(control).toBeFocused();
    await expect(control).toBeInViewport({ ratio: 1 });
  }
  for (const control of actions) {
    const box = await control.boundingBox();
    expect(box?.height).toBeGreaterThanOrEqual(TOUCH_TARGET);
    expect(box?.width).toBeGreaterThan(200);
  }
});

test("a phone shows the step as one line, and a wide screen the list", async ({ page, github }) => {
  await page.setViewportSize({ width: 767, height: 900 });
  await open(page, github, "first-visit");
  const line = page.getByText("Step 1 of 3 · Connect");
  const list = page.getByRole("list", { name: "Setup steps" });
  await expect(line).toBeVisible();
  await expect(list).toBeHidden();

  await page.setViewportSize({ width: 768, height: 900 });
  await expect(line).toBeHidden();
  await expect(list.getByRole("listitem")).toHaveCount(3);
  await expect(list.locator("[aria-current=step]")).toHaveText(/Connect/);
});
