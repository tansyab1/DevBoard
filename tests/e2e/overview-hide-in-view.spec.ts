import type { Page } from "@playwright/test";
import { answerVisits, removeApps, storeApps } from "./support/apps";
import { expect, test } from "./support/test";

/* Hide and Undo (T-077) in a list that the toolbar (T-076) has searched, filtered and sorted. */

test.use({ app: "signed-in" });
test.afterEach(({ stack }) => removeApps(stack));

const main = (page: Page) => page.getByRole("main");
const field = (page: Page) => main(page).getByRole("searchbox", { name: "Filter apps" });
const names = async (page: Page) =>
  (await main(page).locator("tr[data-index] [data-slot=app-link]").allInnerTexts()).map(
    (text) => text.split(/\s/)[0] ?? "",
  );
const nameLink = (page: Page, name: string) =>
  main(page).getByRole("link", { name: new RegExp(`^${name} `) });
const heading = (page: Page) => main(page).getByRole("heading", { level: 1 });
const total = (page: Page, count: number) =>
  expect(main(page).getByText(`${count} apps`, { exact: true })).toBeVisible();
const chosenStatus = (page: Page) =>
  main(page).getByRole("radiogroup", { name: "Status" }).getByRole("radio", { checked: true });
const said = (page: Page) => main(page).locator("p[aria-live=polite]").innerText();

async function hide(page: Page, name: string) {
  await page.getByRole("button", { name: `Actions for octo-labs/${name}`, exact: true }).focus();
  await page.keyboard.press("Enter");
  await page.keyboard.press("End");
  await expect(page.getByRole("menuitem", { name: "Hide app" })).toBeFocused();
  await page.keyboard.press("Enter");
  await expect(nameLink(page, name)).toHaveCount(0);
}
async function undo(page: Page) {
  await page.keyboard.press("Alt+t");
  await page.keyboard.press("Tab");
  await expect(page.getByRole("button", { name: "Undo" })).toBeFocused();
  await page.keyboard.press("Enter");
}

test.beforeEach(async ({ page, stack }) => {
  await answerVisits(page);
  await storeApps(stack, 60);
  await page.setViewportSize({ width: 1440, height: 900 });
});

for (const sort of ["attention", "name", "activity", "release"])
  test(`sorted by ${sort}, with a search and a status: the app goes and comes back in place`, async ({
    page,
  }) => {
    const address = `/?sort=${sort}&status=released&q=app-1`;
    await page.goto(address, { waitUntil: "networkidle" });
    await total(page, 60);
    const before = await names(page);
    expect(before.length).toBeGreaterThan(5);
    const [name = "", next = ""] = before.slice(2);
    const released = Number(/\d+/.exec(await chosenStatus(page).innerText())?.[0]);

    await hide(page, name);
    expect(await names(page)).toEqual(before.filter((each) => each !== name));
    await expect(nameLink(page, next)).toBeFocused();
    await total(page, 59);
    await expect(chosenStatus(page)).toHaveText(`Released (${released - 1})`);

    await undo(page);
    await expect(nameLink(page, name)).toBeFocused();
    await expect(nameLink(page, name)).toBeInViewport();
    expect(await names(page)).toEqual(before);
    await total(page, 60);
    await expect(chosenStatus(page)).toHaveText(`Released (${released})`);
    // The toasts have said it. The number of results belongs to the toolbar, which nobody has used.
    expect(await said(page)).toBe("");
    expect(new URL(page.url()).search).toBe(address.slice(1));
  });

test("the only hit: no match takes its place, and Undo brings it back with the focus", async ({
  page,
}) => {
  await page.goto("/?q=app-58&status=building", { waitUntil: "networkidle" });
  expect(await names(page)).toEqual(["app-58"]);
  await hide(page, "app-58");
  await expect(main(page).getByText('No apps match "app-58" in Building.')).toBeVisible();
  await expect(heading(page)).toBeFocused();
  await total(page, 59);

  await undo(page);
  await expect(nameLink(page, "app-58")).toBeFocused();
  expect(await names(page)).toEqual(["app-58"]);
  await total(page, 60);
  expect(await said(page)).toBe("");
});

for (const [query, what] of [
  ["app-2", "another list"],
  ["zzz", "no match"],
] as const)
  test(`the search changes between hide and Undo, to ${what}: the focus is not lost`, async ({
    page,
  }) => {
    await page.goto("/?q=app-1", { waitUntil: "networkidle" });
    const [name = ""] = await names(page);
    await hide(page, name);
    await field(page).fill(query);
    await expect(nameLink(page, name)).toHaveCount(0);
    const before = await names(page);
    await undo(page);
    await expect(heading(page)).toBeFocused();
    await total(page, 60);
    expect(await names(page)).toEqual(before);

    await field(page).fill("app-1");
    await expect(nameLink(page, name)).toBeVisible();
    await expect(field(page)).toBeFocused();
  });
