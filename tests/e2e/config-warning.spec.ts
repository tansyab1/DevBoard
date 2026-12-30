import type { Page } from "@playwright/test";
import { changeApp, makeLong, removeApps, storeApps, storeConfigMistake } from "./support/apps";
import { expect, test } from "./support/test";
import { expectNoOverflow } from "./support/widths";

test.use({ app: "signed-in" });
test.afterEach(({ stack }) => removeApps(stack));

const header = (page: Page) => page.getByRole("main").locator("header");
const alert = (page: Page) => header(page).getByRole("status");
const TYPO = { code: "unknown_key", line: 4, key: "stauts" };

test("a mistake in .devboard.yml shows under the header of its app, and of no other", async ({
  page,
  stack,
}) => {
  await storeApps(stack, 4);
  await storeConfigMistake(stack, 4, TYPO);
  await page.goto("/apps/octo-labs/app-4");
  await expect(alert(page)).toHaveText(
    "`.devboard.yml` couldn't be parsed (line 4: unknown key `stauts`). Using derived values.",
  );
  const links = await header(page)
    .getByRole("link", { name: /^Repository/ })
    .boundingBox();
  const warning = await alert(page).boundingBox();
  expect(warning?.y).toBeGreaterThan((links?.y ?? Infinity) + (links?.height ?? 0));

  await page.goto("/apps/octo-labs/app-2");
  await expect(page.getByRole("heading", { level: 1, name: "app-2" })).toBeVisible();
  await expect(page.getByText(/couldn't be parsed/)).toHaveCount(0);
});

test("a valid file shows its status, its source and its links", async ({ page, stack }) => {
  await storeApps(stack, 4);
  const links = [
    { type: "docs", label: "Docs", url: "https://docs.example.com" },
    { type: "custom", label: "Status page", url: "https://status.example.com" },
  ];
  await changeApp(
    stack,
    4,
    `config_status = 'maintained', config_links = '${JSON.stringify(links)}'`,
  );
  await page.goto("/apps/octo-labs/app-4");
  await expect(header(page)).toContainText("Maintained");
  await expect(header(page)).toContainText("set in .devboard.yml");
  for (const { label, url } of links) {
    const link = header(page).getByRole("link", { name: `${label} (opens external site)` });
    await expect(link).toHaveAttribute("href", url);
    await expect(link).toHaveAttribute("rel", "noopener noreferrer");
  }
  await expect(alert(page)).toHaveCount(0);
});

for (const key of ["W".repeat(80), "<img src=x onerror=alert(1)>", "\u05D0".repeat(80)]) {
  test(`the header fits with the longest texts and the key ${key.slice(0, 8)}, also at 200% text`, async ({
    page,
    stack,
  }) => {
    await storeApps(stack, 6);
    const name = await makeLong(stack, 6);
    await storeConfigMistake(stack, 6, { ...TYPO, line: 65_536, key });
    await page.goto(`/apps/octo-labs/${name}`);
    await expect(alert(page)).toContainText(`(line 65536: unknown key \`${key}\`)`);
    await expectNoOverflow(page);
    await page.evaluate(() => (document.documentElement.style.fontSize = "200%"));
    await expectNoOverflow(page);
    await page.setViewportSize({ width: 320, height: 900 });
    // Nothing of the text is cut off inside the box either.
    const { inner, outer } = await alert(page).evaluate((box) => ({
      inner: box.scrollWidth,
      outer: box.clientWidth,
    }));
    expect(inner).toBeLessThanOrEqual(outer);
  });
}
