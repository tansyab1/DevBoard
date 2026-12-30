import { readFileSync } from "node:fs";
import type { Page } from "@playwright/test";
import { withSeededPage } from "@/tests/e2e/support/seeded-page";
import { IMAGE } from "@/tests/e2e/support/browsers";
import { FIXED_TIME, expect, preparePage, test, VISUAL_WIDTHS } from "./test";

const inter = readFileSync(
  "node_modules/@fontsource-variable/inter/files/inter-latin-wght-normal.woff2",
).toString("base64");

/** Text, a moving box, the time and the zone: what makes two pictures differ. */
const SEED = {
  head: `<style>
    @font-face { font-family: Inter; src: url(data:font/woff2;base64,${inter}); font-weight: 100 900 }
    body { font: 16px Inter; margin: 16px; background: Canvas; color: CanvasText; color-scheme: light }
    .dark body { color-scheme: dark }
    div { width: 40px; height: 40px; background: green; animation: move 1s infinite alternate }
    @keyframes move { to { transform: translateX(200px) } }
  </style>`,
  body: `<h1>Seeded page</h1><p></p><div></div><script>
    document.querySelector("p").textContent =
      new Date().toLocaleString(undefined, { dateStyle: "medium", timeStyle: "long" });
  </script>`,
};

test("two pictures of one page are the same, byte by byte", async ({ page }) => {
  await withSeededPage(SEED, async (url) => {
    const take = async (tab: Page) => {
      await tab.goto(url);
      await preparePage(tab, { width: 320, theme: "light" });
      return tab.screenshot({ animations: "disabled" });
    };
    const first = await take(page);
    await expect(page.locator("p")).toHaveText("24 Dec 2026, 12:00:00 GMT+7");
    expect(first.equals(await take(page))).toBe(true);
  });
});

test("a change of one word is found in both themes", async ({ page }) => {
  await withSeededPage(SEED, async (url) => {
    for (const theme of ["light", "dark"] as const) {
      await page.goto(url);
      await preparePage(page, { width: 320, theme });
      await expect(page).toHaveScreenshot(`seeded-${theme}.png`);
      await page.locator("h1").evaluate((heading) => (heading.textContent = "Seeded pane"));
      await expect(
        expect(page).toHaveScreenshot(`seeded-${theme}.png`, { timeout: 2_000 }),
      ).rejects.toThrow(/pixels/);
    }
  });
});

test("the browser is the one of the container, with the version of Playwright", async ({
  page,
  connectOptions,
}) => {
  expect(connectOptions?.wsEndpoint).toMatch(/^ws:/);
  const { version } = JSON.parse(
    readFileSync("node_modules/@playwright/test/package.json", "utf8"),
  ) as { version: string };
  expect(IMAGE).toContain(`:v${version}-`);
  expect(IMAGE).toMatch(/@sha256:[\da-f]{64}$/);
  await page.goto("about:blank");
  expect(await page.evaluate(() => Date.now())).toBe(Date.parse(FIXED_TIME));
  expect(VISUAL_WIDTHS).toEqual([320, 768, 1024, 1440]);
});

test("preparePage waits for Inter and refuses a page that asked for it and did not get it", async ({
  page,
}) => {
  const head =
    "<style>@font-face{font-family:Inter;src:url(/none.woff2)}body{font-family:Inter}</style>";
  await withSeededPage({ head, body: "<h1>Seeded</h1>" }, async (url) => {
    await page.goto(url);
    await expect(preparePage(page, { width: 320, theme: "light" })).rejects.toThrow(/Inter/);
  });
});
