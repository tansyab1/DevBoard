import type { Locator, Page } from "@playwright/test";
import { answerVisits, changeApp, makeLong, removeApps, storeApps } from "./support/apps";
import { expect, test } from "./support/test";
import { expectNoOverflow } from "./support/widths";

test.use({ app: "signed-in" });
test.beforeEach(({ page }) => answerVisits(page));
test.afterEach(({ stack }) => removeApps(stack));

const APP = "/apps/octo-labs/app-2";
const TABS = [
  ["Overview", ""],
  ["Releases", "/releases"],
  ["Community", "/community"],
  ["Trends", "/trends"],
] as const;
const main = (page: Page) => page.getByRole("main");
const heading = (page: Page, name: string) =>
  main(page).getByRole("heading", { level: 1, name, exact: true });
const tab = (page: Page, name: string) => page.getByRole("tab", { name, exact: true });
/** The page behind a tab is there, and not only its placeholder. */
async function expectTab(page: Page, name: string, address: string): Promise<void> {
  await expect(page).toHaveURL(new RegExp(`${address}$`));
  await expect(page.getByRole("tab", { selected: true })).toHaveText(name);
  await expect(page.getByRole("tabpanel", { name })).toHaveAttribute("aria-busy", "false");
}

test("the arrow keys, Home and End open the tabs, each with its URL, title and reload", async ({
  page,
  stack,
}) => {
  await storeApps(stack, 2);
  const errors: string[] = [];
  page.on("pageerror", ({ message }) => errors.push(message));
  page.on("console", (message) => message.type() === "error" && errors.push(message.text()));
  await page.goto(APP);
  await expect(heading(page, "app-2")).toBeVisible();
  await tab(page, "Overview").focus();

  for (const [name, path] of [...TABS.slice(1), TABS[0]]) {
    await page.keyboard.press("ArrowRight");
    await expectTab(page, name, APP + path);
    await expect(tab(page, name)).toBeFocused();
    await expect(page).toHaveTitle(new RegExp(`^app-2 · ${name}`));
  }
  await page.keyboard.press("End");
  await expectTab(page, "Trends", `${APP}/trends`);
  await page.keyboard.press("Home");
  await expectTab(page, "Overview", APP);
  // Faster than the pages come: the last one counts.
  for (const [key, name] of [
    ["ArrowRight", "Releases"],
    ["ArrowRight", "Community"],
    ["ArrowRight", "Trends"],
    ["ArrowLeft", "Community"],
  ] as const) {
    await page.keyboard.press(key);
    await expect(tab(page, name)).toBeFocused();
  }
  await expectTab(page, "Community", `${APP}/community`);
  await expect(tab(page, "Community")).toBeFocused();

  await page.reload();
  await expectTab(page, "Community", `${APP}/community`);
  await expect(heading(page, "app-2")).toBeVisible();
  await tab(page, "Community").focus();
  await page.keyboard.press("Tab");
  await expect(page.getByRole("tabpanel")).toBeFocused();
  expect(errors).toEqual([]);
});

test("Back goes one tab back for each click, and then to the overview", async ({ page, stack }) => {
  await storeApps(stack, 2);
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto("/");
  await main(page)
    .getByRole("link", { name: /^app-2 / })
    .click();
  await expect(heading(page, "app-2")).toBeVisible();
  await tab(page, "Trends").click();
  await expectTab(page, "Trends", `${APP}/trends`);
  await page.goBack();
  await expectTab(page, "Overview", APP);
  await page.goBack();
  await expect(heading(page, "Overview")).toBeVisible();
});

for (const [name, options] of [
  // Cmd on a Mac.
  ["Ctrl or Cmd click", { modifiers: ["ControlOrMeta"] }],
  ["a middle click", { button: "middle" }],
] as const)
  test(`${name} opens a tab of S3 in a new tab of the browser, and this page stays`, async ({
    page,
    context,
    stack,
  }) => {
    await storeApps(stack, 2);
    await page.goto(APP);
    await expect(heading(page, "app-2")).toBeVisible();
    const before = await page.evaluate(() => history.length);

    const [opened] = await Promise.all([
      context.waitForEvent("page"),
      tab(page, "Trends").click(options as Parameters<Locator["click"]>[0]),
    ]);

    await expect(opened).toHaveURL(new RegExp(`${APP}/trends$`));
    await expect(opened.getByRole("tab", { selected: true })).toHaveText("Trends");
    await expectTab(page, "Overview", APP);
    expect(await page.evaluate(() => history.length)).toBe(before);
    await opened.close();
    // The guard and the tabs still work here.
    await tab(page, "Releases").click();
    await expectTab(page, "Releases", `${APP}/releases`);
    await expect(tab(page, "Releases")).toBeFocused();
    await page.goBack();
    await expectTab(page, "Overview", APP);
  });

test("no tab of an app is fetched before somebody opens it", async ({ page, stack }) => {
  await storeApps(stack, 2);
  const fetched: string[] = [];
  page.on("request", (request) => {
    if (/\/(releases|community|trends)/.test(new URL(request.url()).pathname))
      fetched.push(request.url());
  });
  await page.goto(APP, { waitUntil: "networkidle" });
  await tab(page, "Trends").hover();
  await tab(page, "Overview").focus();
  await page.waitForLoadState("networkidle");
  expect(fetched).toEqual([]);
});

test("an unknown tab is no page, and says the same for every app", async ({ page, stack }) => {
  await storeApps(stack, 2);
  await changeApp(stack, 1, "visibility = 'hidden', hidden_at = now()");
  for (const address of [`${APP}/nothing`, `${APP}/Releases`, "/apps/octo-labs/app-1/nothing"]) {
    await page.goto(address);
    await expect(page.getByRole("heading", { level: 1 })).toHaveText("404");
    await expect(page.getByRole("tab")).toHaveCount(0);
  }
});

test("hidden and unknown apps have the same page at the address of each tab", async ({
  page,
  stack,
}) => {
  await storeApps(stack, 2);
  await changeApp(stack, 1, "visibility = 'hidden', hidden_at = now()");
  for (const [, path] of TABS) {
    const seen: string[] = [];
    for (const name of ["app-1", "never-there"]) {
      await page.goto(`/apps/octo-labs/${name}${path}`);
      await expect(page.getByRole("heading", { level: 1 })).toHaveText("404");
      await expect(page.getByRole("tab")).toHaveCount(0);
      // The top bar loads it after the page.
      await expect(page.getByRole("banner")).toContainText(/Synced|Not synced/);
      seen.push(`${await page.title()}\n${await page.locator("body").innerText()}`);
    }
    expect(seen[0]?.replaceAll("app-1", "")).toBe(seen[1]?.replaceAll("never-there", ""));
  }
});

test("after a hide, no earlier visit and no earlier tab of the app comes back", async ({
  page,
  stack,
}) => {
  await storeApps(stack, 4);
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto("/");
  const toApp = async () => {
    await main(page)
      .getByRole("link", { name: /^app-2 / })
      .click();
    await expect(heading(page, "app-2")).toBeVisible();
  };
  await toApp();
  await tab(page, "Releases").click();
  await expectTab(page, "Releases", `${APP}/releases`);
  await page.getByRole("link", { name: "Overview", exact: true }).first().click();
  await expect(heading(page, "Overview")).toBeVisible();
  await toApp();
  await tab(page, "Community").click();
  await expectTab(page, "Community", `${APP}/community`);
  // Every state of the page, also one that shows for a moment only.
  await page.evaluate(() => {
    const seen: string[] = ((window as unknown as { seen: string[] }).seen = []);
    new MutationObserver(() => {
      const title = document.querySelector("main h1")?.textContent;
      if (title && title !== seen.at(-1)) seen.push(title);
    }).observe(document.body, { subtree: true, childList: true, characterData: true });
  });
  await page.getByRole("button", { name: "Actions for octo-labs/app-2" }).click();
  await page.getByRole("menuitem", { name: "Hide app" }).click();
  await expect(heading(page, "Overview")).toBeFocused();
  const readSeen = () => page.evaluate(() => (window as unknown as { seen?: string[] }).seen);
  const before = (await readSeen())?.length ?? 0;

  for (const path of [APP, "/", `${APP}/releases`, APP, "/"]) {
    await page.goBack();
    await expect(page).toHaveURL(new RegExp(`${path}$`));
    await expect(page.getByRole("heading", { level: 1 })).toHaveText(
      path === "/" ? "Overview" : "404",
    );
  }
  expect((await readSeen())?.slice(before) ?? []).not.toContain("app-2");
});

for (const textSize of ["100%", "200%"]) {
  test(`the tabs stay one line that scrolls, with a long name and text of ${textSize}`, async ({
    page,
    stack,
  }) => {
    await storeApps(stack, 6);
    const name = await makeLong(stack, 6);
    await page.setViewportSize({ width: 320, height: 900 });
    await page.goto(`/apps/octo-labs/${name}/trends`);
    await expect(heading(page, name)).toBeVisible();
    await page.evaluate((size) => (document.documentElement.style.fontSize = size), textSize);
    await tab(page, "Trends").focus();

    for (const key of ["Home", "ArrowRight", "ArrowRight", "ArrowRight"]) {
      await page.keyboard.press(key);
      const chosen = page.getByRole("tab", { selected: true });
      await expect(chosen).toBeFocused();
      // All of the label can be read, and none of it is under the edge.
      await expect(chosen).toBeInViewport({ ratio: 0.99 });
      const box = await chosen.boundingBox();
      expect(box?.height).toBeGreaterThanOrEqual(24);
    }
    const tops = await page
      .getByRole("tab")
      .evaluateAll((tabs) => new Set(tabs.map((each) => each.getBoundingClientRect().y)).size);
    expect(tops).toBe(1);
    await expectNoOverflow(page);
  });
}

test("the tabs stay under the top bar, and the header does not move when a tab opens", async ({
  page,
  stack,
}) => {
  await storeApps(stack, 2);
  await page.setViewportSize({ width: 1024, height: 700 });
  await page.goto(APP);
  await expect(heading(page, "app-2")).toBeVisible();
  const list = page.getByRole("tablist", { name: "App sections" });
  const at = async () => Math.round((await list.boundingBox())?.y ?? -1);
  const top = await at();
  await tab(page, "Releases").click();
  await expectTab(page, "Releases", `${APP}/releases`);
  expect(await at()).toBe(top);

  // T-081 to T-091 fill the panels. Until then this one is made as long as a real one.
  await page.getByRole("tabpanel").evaluate((panel) => (panel.style.minHeight = "3000px"));
  await page.mouse.wheel(0, 1500);
  await expect.poll(at).toBe(48);
  await tab(page, "Community").click();
  await expectTab(page, "Community", `${APP}/community`);
  const panelTop = (await page.getByRole("tabpanel").boundingBox())?.y ?? -1;
  expect(panelTop).toBeGreaterThanOrEqual(48 + 44);
});
