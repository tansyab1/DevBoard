import { expect, test } from "../test";
import { withSeededPage } from "../seeded-page";

/*
 * Not part of a suite. `runNested()` runs these tests in a Playwright of their own, because most of them
 * must fail, and the tests of the harness look at how.
 */
const POLICY = "default-src 'none'; script-src 'self'";
const INLINE = { body: "<h1>Seeded</h1><script>document.title = 'Ran'</script>" };

test("a page that keeps its policy", async ({ page }) => {
  await withSeededPage(
    { body: "<h1>Seeded</h1>", headers: { "Content-Security-Policy": POLICY } },
    async (url) => {
      await page.goto(url);
      await expect(page.locator("h1")).toBeVisible();
    },
  );
});

test("an inline script", async ({ page }) => {
  await withSeededPage(
    { ...INLINE, headers: { "Content-Security-Policy": POLICY } },
    async (url) => {
      await page.goto(url);
    },
  );
});

test("a policy that only reports", async ({ page }) => {
  await withSeededPage(
    { ...INLINE, headers: { "Content-Security-Policy-Report-Only": POLICY } },
    async (url) => {
      await page.goto(url);
    },
  );
});

test("a request to an outside host", async ({ page }) => {
  await withSeededPage(
    { body: '<img src="http://outside.test/a.png?token=marker" alt="">' },
    async (url) => {
      await page.goto(url);
    },
  );
});

test("a wrong expectation", async ({ page, context }) => {
  await withSeededPage({ body: "<h1>Seeded</h1>" }, async (url) => {
    await context.addCookies([{ name: "session", value: ["marker", "cookie"].join("-"), url }]);
    await page.goto(url);
    await expect(page.locator("h1")).toHaveText("Other", { timeout: 1 });
  });
});
