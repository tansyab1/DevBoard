import type { Page } from "@playwright/test";
import { answerVisits, removeApps, storeApps } from "./support/apps";
import { expect, test } from "./support/test";
import { expectNoOverflow, WIDTHS } from "./support/widths";

test.use({ app: "signed-in" });
test.beforeEach(({ page }) => answerVisits(page));
test.afterEach(({ stack }) => removeApps(stack));

const ID = "00000000-0000-4000-8000-000000000000";
const ago = (minutes: number) => new Date(Date.now() - minutes * 60_000).toISOString();
const run = (kind: string) => ({ id: ID, kind, status: "running", total: 200, finished: 137 });

interface Status {
  readonly state: string;
  /** How many minutes ago all apps were synced. */
  readonly age: number | null;
  readonly activeRun?: ReturnType<typeof run>;
  readonly text: string;
}
const STATES: readonly Status[] = [
  { state: "fresh", age: 25.5, text: "Synced 25 min ago" },
  { state: "stale", age: 60 * 24 * 7 * 110.5, text: "110 wk old" },
  { state: "syncing", age: 5, text: "Syncing…" },
  { state: "syncing", age: null, activeRun: run("import"), text: "Importing 137 of 200" },
  { state: "never", age: null, text: "Not synced yet" },
  { state: "error", age: 5, text: "Sync failed" },
  { state: "unavailable", age: null, text: "Sync status unavailable" },
];

/** Answers for the server. Without a state the answer never comes. */
async function answerStatus(page: Page, status: Status | undefined): Promise<void> {
  const meta = { requestId: "r", serverTime: ago(0) };
  await page.route("**/api/v1/sync-runs/*", (route) =>
    route.fulfill({
      json: { data: { ...run("import"), succeeded: 137, failed: 0, items: [] }, meta },
    }),
  );
  await page.route("**/api/v1/sync-status*", async (route) => {
    if (!status) return;
    const { state, age, activeRun = null } = status;
    if (state !== "unavailable")
      return route.fulfill({
        json: {
          data: {
            global: { state, lastSyncedAt: age === null ? null : ago(age) },
            activeRun,
            apps: [],
          },
          meta,
        },
      });
    const problem = { type: "about:blank", title: "", code: "forbidden", requestId: "r" };
    await route.fulfill({
      status: 403,
      contentType: "application/problem+json",
      body: JSON.stringify({ ...problem, status: 403 }),
    });
  });
}

const bar = (page: Page) => page.getByRole("banner");

/** What is wrong with the room in the bar, at every width of NR-019 and one below the tablet, for one text size. */
async function problemsAt(page: Page, textSize: string): Promise<string[]> {
  await page.evaluate((size) => (document.documentElement.style.fontSize = size), textSize);
  const problems: string[] = [];
  for (const width of [...WIDTHS, 767]) {
    await page.setViewportSize({ width, height: 900 });
    const found = await bar(page).evaluate((header) => {
      const wrong: string[] = [];
      const parts = [...(header.firstElementChild?.children ?? [])].filter(
        (part) => part.getClientRects().length > 0,
      );
      const boxes = parts.map((part) => part.getBoundingClientRect());
      boxes.forEach((box, index) => {
        const next = boxes[index + 1]?.left ?? innerWidth;
        if (box.right > next + 0.5) wrong.push(`part ${index} covers ${box.right - next} px`);
      });
      for (const button of header.querySelectorAll("button")) {
        const { width: wide, height } = button.getBoundingClientRect();
        const least = innerWidth < 768 ? 44 : 24;
        if (wide > 0 && Math.min(wide, height) < least) wrong.push(`${wide} x ${height} px button`);
      }
      return wrong;
    });
    problems.push(...found.map((problem) => `${width} px, ${textSize}: ${problem}`));
  }
  return problems;
}

for (const status of [...STATES, undefined]) {
  test(`the bar has room for "${status?.text ?? "loading"}" at every width and text size`, async ({
    page,
    stack,
  }) => {
    await storeApps(stack, 2);
    await answerStatus(page, status);
    await page.setViewportSize({ width: 320, height: 900 });
    await page.goto("/");
    const text = bar(page).getByText(status?.text ?? "Overview", { exact: true });
    await expect(text).toBeVisible();
    // At 100% everybody can read it.
    expect((await text.boundingBox())?.width).toBeGreaterThan(40);

    expect([...(await problemsAt(page, "100%")), ...(await problemsAt(page, "200%"))]).toEqual([]);

    await expectNoOverflow(page);
    // The text is there for a screen reader also where only the icon has room.
    await page.setViewportSize({ width: 320, height: 900 });
    await expect(text).toBeVisible();
  });
}

test("every page has room for its bar", async ({ page, stack }) => {
  await storeApps(stack, 3);
  await answerStatus(page, STATES.at(-1));
  const problems: string[] = [];
  // The overview is in the tests above.
  for (const path of [
    "/apps/octo-labs/a-repository-with-a-very-long-name-3",
    "/settings/account",
    "/settings/appearance",
    "/settings/apps",
    "/settings/sync",
  ]) {
    await page.goto(path);
    await expect(bar(page).getByText("Sync status unavailable")).toHaveCount(1);
    const found = [...(await problemsAt(page, "100%")), ...(await problemsAt(page, "200%"))];
    problems.push(...found.map((problem) => `${path} at ${problem}`));
  }
  expect(problems).toEqual([]);
});

/** What is wrong with the settings page at one width: too wide, or a link of the menu cut off or covered. */
const settingsProblems = (page: Page) =>
  page.getByRole("navigation", { name: "Settings" }).evaluate((menu) => {
    const { scrollWidth, clientWidth } = document.documentElement;
    const sections = menu.nextElementSibling?.getBoundingClientRect();
    const isBeside = !!sections && sections.top < menu.getBoundingClientRect().bottom;
    const end = isBeside ? sections.left : clientWidth;
    const cut = [...menu.querySelectorAll("a")].filter(
      (link) => link.scrollWidth > link.clientWidth || link.getBoundingClientRect().right > end,
    );
    return {
      isBeside,
      wrong: [
        ...(scrollWidth > clientWidth ? [`the page is ${scrollWidth - clientWidth} px wider`] : []),
        ...cut.map((link) => `"${link.textContent}" is cut off`),
      ],
    };
  });

/** Every problem of the open settings page. */
async function allSettingsProblems(page: Page): Promise<string[]> {
  const problems: string[] = [];
  for (const textSize of ["100%", "200%"]) {
    await page.evaluate((size) => (document.documentElement.style.fontSize = size), textSize);
    for (const width of [...WIDTHS, 767]) {
      await page.setViewportSize({ width, height: 900 });
      const { isBeside, wrong } = await settingsProblems(page);
      problems.push(...wrong.map((problem) => `${width} px, ${textSize}: ${problem}`));
      // The menu is beside the sections from 1024 px (ux-spec.md, S5).
      if (textSize === "100%" && isBeside !== width >= 1024)
        problems.push(`${width} px: the menu is ${isBeside ? "beside" : "above"} the sections`);
    }
  }
  return problems;
}

for (const name of ["Sync", "Apps", "Appearance", "Account"]) {
  test(`Settings › ${name} has room at every width and text size`, async ({ page }) => {
    await page.goto(`/settings/${name.toLowerCase()}`);
    await expect(page.getByRole("heading", { level: 2, name, exact: true })).toBeVisible();
    if (name === "Sync") await expect(page.getByRole("combobox")).toBeVisible();
    expect(await allSettingsProblems(page)).toEqual([]);
  });
}

test("Settings › Sync has room while it loads and after a failure", async ({ page }) => {
  const answers = Promise.withResolvers<undefined>();
  await page.route(/\/api\/v1\/(settings|rate-limits)$/, async (route) => {
    await answers.promise;
    const problem = { type: "about:blank", title: "", status: 403, code: "forbidden" };
    await route.fulfill({
      status: 403,
      contentType: "application/problem+json",
      body: JSON.stringify({ ...problem, requestId: "r" }),
    });
  });
  await page.goto("/settings/sync");
  await expect(page.getByRole("group", { name: "Sync interval" })).toHaveAttribute(
    "aria-busy",
    "true",
  );
  expect(await allSettingsProblems(page)).toEqual([]);

  answers.resolve(undefined);
  await expect(page.getByRole("main").getByRole("alert")).toHaveCount(2);
  expect(await allSettingsProblems(page)).toEqual([]);
});
