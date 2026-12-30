import type { Page } from "@playwright/test";
import { answerVisits, changeApp, removeApps, storeApps } from "./support/apps";
import {
  EMPTY_TITLE,
  LONG_LOGIN,
  LONG_TITLE,
  makeCommunityHostile,
  moveContributors,
  storeCommunity,
  TURNED_TITLE,
} from "./support/community";
import { expect, test } from "./support/test";
import { expectNoOverflow } from "./support/widths";

test.use({ app: "signed-in" });
test.beforeEach(({ page }) => answerVisits(page));
test.afterEach(({ stack }) => removeApps(stack));

const TAB = "/apps/octo-labs/app-4/community";
const AVATARS = "https://avatars.githubusercontent.com/**";
/** "23 Dec 2026, 13:02 GMT+7", in the time zone of the browser. */
const DATE = String.raw`\d{1,2} \w{3,4} \d{4}, \d{2}:\d{2} GMT\+7`;
const panel = (page: Page) => page.getByRole("tabpanel", { name: "Community" });
const rows = (page: Page, list: string) =>
  panel(page).getByRole("list", { name: list, exact: true }).getByRole("listitem");
const text = (page: Page, value: string) => panel(page).getByText(value, { exact: true });

async function open(page: Page): Promise<void> {
  await page.goto(TAB);
  await expect(panel(page).getByRole("heading", { level: 2, name: "Community" })).toBeVisible();
}

test("7, 3 and 23, ten of each list with their dates, and only GitHub behind the links", async ({
  page,
  stack,
}) => {
  await storeApps(stack, 4);
  await storeCommunity(stack, 4);
  await page.route(AVATARS, (route) => route.abort());
  const errors: string[] = [];
  const hosts = new Set<string>();
  page.on("pageerror", ({ message }) => errors.push(message));
  page.on("console", (message) => {
    // A blocked picture is an error of the network, and the page is made for it.
    if (message.type() === "error" && !message.location().url.startsWith("https://avatars."))
      errors.push(message.text());
  });
  page.on("request", (request) => hosts.add(new URL(request.url()).host));
  await open(page);

  for (const [label, count] of [
    ["Open issues", "7"],
    ["Open PRs", "3"],
    ["Contributors", "23"],
  ] as const) {
    const term = panel(page).getByRole("term").filter({ hasText: label });
    await expect(term.locator("xpath=following-sibling::dd")).toHaveText(count);
  }
  for (const [list, first, state] of [
    ["Recent issues", "issues/101", "Closed"],
    ["Recent pull requests", "pull/201", "Merged"],
  ] as const) {
    await expect(panel(page).getByRole("heading", { level: 3, name: list })).toBeVisible();
    await expect(rows(page, list)).toHaveCount(10);
    await expect(rows(page, list).first()).toContainText("Open");
    await expect(rows(page, list).last()).toContainText(state);
    await expect(rows(page, list).first()).toContainText(new RegExp(`opened 5 h ago · ${DATE}`));
    await expect(rows(page, list).first().getByRole("link")).toHaveAttribute(
      "href",
      `https://github.com/octo-labs/app-4/${first}`,
    );
  }
  await expect(rows(page, "Recent issues").first()).toContainText("First-time contributor");
  await expect(rows(page, "Recent issues").nth(1)).toContainText("Unknown author");
  await expect(rows(page, "Contributors")).toHaveCount(10);
  await expect(rows(page, "Contributors").first()).toContainText(/hiker-1\s*1,240 contributions/);
  expect(errors).toEqual([]);
  expect([...hosts].filter((host) => host.includes("github.com"))).toEqual([]);
});

test("a blocked avatar leaves initials of the same size, and nothing moves", async ({
  page,
  stack,
}) => {
  await storeApps(stack, 4);
  await storeCommunity(stack, 4);
  const block = Promise.withResolvers<undefined>();
  await page.route(AVATARS, async (route) => {
    await block.promise;
    await route.abort();
  });
  await page.goto(TAB, { waitUntil: "domcontentloaded" });
  const pictures = panel(page).locator("[data-slot=avatar-image]");
  await expect(pictures).not.toHaveCount(0);
  await expect(text(page, "Contributors").first()).toBeVisible();
  // The dates have the zone of the browser from here on.
  await expect(rows(page, "Recent issues").first().locator("time")).toBeVisible();
  const boxes = () =>
    panel(page)
      .locator("li, [data-slot=avatar]")
      .evaluateAll((all) =>
        all.map((each) => {
          const { x, width, height } = each.getBoundingClientRect();
          return [x, (each as HTMLElement).offsetTop, width, height];
        }),
      );
  const before = await boxes();

  block.resolve(undefined);
  // Those outside the window are not asked for before somebody scrolls to them.
  const last = rows(page, "Contributors").last();
  await last.scrollIntoViewIfNeeded();
  await expect(last.locator("[data-slot=avatar-image]")).toHaveCount(0);
  await expect(last.locator("[data-slot=avatar]")).toHaveText("H1");
  expect(await boxes()).toEqual(before);
});

test("an app without items, one without a sync and one that is hidden", async ({ page, stack }) => {
  await storeApps(stack, 4);
  await changeApp(stack, 4, "open_issues = 0, contributors = 0");
  await open(page);
  await expect(
    panel(page).getByRole("heading", { level: 3, name: "No open issues or pull requests" }),
  ).toBeVisible();
  await expect(
    text(page, "New issues and pull requests appear here after the next sync."),
  ).toBeVisible();
  await expect(text(page, "No contributors yet.")).toBeVisible();

  await changeApp(stack, 4, "last_synced_at = null, open_issues = null, contributors = null");
  await open(page);
  await expect(text(page, "Not synced yet")).toBeVisible();
  await expect(panel(page)).not.toContainText("next sync");
  await expect(panel(page).getByRole("term")).toHaveCount(0);

  await storeCommunity(stack, 4);
  await changeApp(stack, 4, "visibility = 'hidden', hidden_at = now()");
  await page.goto(TAB);
  await expect(page.getByRole("heading", { level: 1 })).toHaveText("404");
  expect(await page.content()).not.toMatch(/The map of day|hiker-/);
});

test("a tab that cannot be read says so in its place, and Retry brings it", async ({
  page,
  stack,
}) => {
  await storeApps(stack, 4);
  await storeCommunity(stack, 4);
  await page.route(AVATARS, (route) => route.abort());
  await moveContributors(stack, "away");
  try {
    await page.goto(TAB);
    await expect(panel(page).getByRole("alert")).toContainText("Couldn't load community activity.");
    await expect(page.getByRole("heading", { level: 1, name: "app-4" })).toBeVisible();
    // The other tabs go on working.
    for (const tab of ["Overview", "Releases", "Trends", "Community"]) {
      await page.getByRole("tab", { name: tab }).click();
      await expect(page.getByRole("tabpanel", { name: tab })).toBeVisible();
      await expect(page.locator("[role=tabpanel] [aria-busy=true]")).toHaveCount(0);
      const failures = page.getByRole("tabpanel").getByRole("alert");
      await expect(failures).toHaveCount(tab === "Community" ? 1 : 0);
    }
  } finally {
    await moveContributors(stack, "back");
  }
  await panel(page).getByRole("button", { name: "Retry" }).press("Enter");
  await expect(rows(page, "Contributors")).toHaveCount(10);
  await expect(panel(page).getByRole("alert")).toHaveCount(0);
  await expect(panel(page)).toBeFocused();
});

for (const textSize of ["100%", "200%"]) {
  test(`foreign text of any length stays inside, with text of ${textSize}`, async ({
    page,
    stack,
  }) => {
    await storeApps(stack, 4);
    await storeCommunity(stack, 4);
    await makeCommunityHostile(stack, 4);
    await page.route(AVATARS, (route) => route.abort());
    await open(page);
    await page.evaluate((size) => (document.documentElement.style.fontSize = size), textSize);

    await expect(text(page, LONG_TITLE)).toBeVisible();
    await expect(text(page, LONG_LOGIN).first()).toBeVisible();
    await expectNoOverflow(page);
    await page.setViewportSize({ width: 320, height: 900 });
    // The number stands behind the title, also behind one that turns the direction.
    const turned = panel(page).getByRole("link").filter({ hasText: TURNED_TITLE });
    await expect(turned).toHaveAccessibleName(/#102 \(opens GitHub\)$/);
    const isBehind = await turned.evaluate((link) => {
      const title = link.querySelector("bdi")?.getBoundingClientRect();
      const mark = link.querySelector("bdi + span")?.getBoundingClientRect();
      return title && mark && (mark.left >= title.right - 1 || mark.top >= title.bottom - 1);
    });
    expect(isBehind).toBe(true);
    // A title without a visible letter still has something to press.
    const hidden = panel(page).getByRole("link").filter({ hasText: EMPTY_TITLE });
    expect((await hidden.boundingBox())?.width).toBeGreaterThanOrEqual(24);
  });
}
