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
const COUNTED = {
  ...{ willImport: 1_000, granted: 1_005, excludedForks: 3, excludedArchived: 2, purged: 1 },
};
const NONE = { willImport: 0, granted: 0, excludedForks: 0, excludedArchived: 0, purged: 0 };

/** What the preview answers, and a text that the page then shows. `null` stands for a failure. */
const STATES = {
  counted: [COUNTED, "1,000 repositories will be imported"],
  "other-grant": [COUNTED, "GitHub controls which repositories"],
  loading: ["never", "Include forks"],
  failed: [null, "Couldn't count the repositories."],
  "nothing-chosen": [{ ...NONE, granted: 3, excludedForks: 3 }, "No repositories match"],
  empty: [NONE, "No repositories were shared with DevBoard"],
  "not-started": [COUNTED, "Couldn't start the import."],
} as const;
type State = keyof typeof STATES;

/** The connection counts the grants too. */
async function answerNoGrant(page: Page) {
  await page.route("**/api/v1/github-connection", async (route) => {
    const response = await route.fetch();
    const json = (await response.json()) as { data: object };
    await route.fulfill({ response, json: { ...json, data: { ...json.data, grantedCount: 0 } } });
  });
}

async function open(page: Page, github: GithubControl, name: State) {
  const [preview, text] = STATES[name];
  await installApp(github);
  await checkUntil(page, "connected");
  const meta = { serverTime: "2026-12-29T06:05:00Z" };
  await page.route("**/api/v1/import-preview?*", (route) => {
    if (preview === "never") return;
    return preview ? route.fulfill({ json: { data: preview, meta } }) : route.abort();
  });
  await page.route("**/api/v1/imports", (route) => route.abort());
  if (name === "empty") await answerNoGrant(page);
  await page.goto("/onboarding?step=scope");
  if (name === "other-grant") {
    await page.getByRole("radio", { name: /^Only selected/ }).click();
  }
  if (name === "not-started") await page.getByRole("button", { name: "Start import" }).click();
  await expect(page.getByRole("main").getByText(text).first()).toBeVisible({ timeout: 20_000 });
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
  await open(page, github, "counted");
  const button = (name: string) => page.getByRole("button", { name });
  const switches = [
    page.getByRole("switch", { name: "Include forks" }),
    page.getByRole("switch", { name: "Include archived repositories" }),
  ];
  for (const control of [
    page.getByRole("radio", { name: "All repositories" }),
    ...switches,
    button("Back"),
    button("Start import"),
  ]) {
    await page.keyboard.press("Tab");
    await expect(control).toBeFocused();
    await expect(control).toBeInViewport({ ratio: 1 });
  }

  const [start, back] = [
    await button("Start import").boundingBox(),
    await button("Back").boundingBox(),
  ];
  expect(start?.height).toBeGreaterThanOrEqual(TOUCH_TARGET);
  expect(back?.height).toBeGreaterThanOrEqual(TOUCH_TARGET);
  expect(start?.width).toBeGreaterThan(200);
  expect(start?.y).toBeLessThan(back?.y ?? 0);
  // The areas of two switches do not overlap: each is 44 px high around its middle.
  const [first, second] = await Promise.all(switches.map((control) => control.boundingBox()));
  expect((second?.y ?? 0) - (first?.y ?? 0)).toBeGreaterThanOrEqual(TOUCH_TARGET);
});
