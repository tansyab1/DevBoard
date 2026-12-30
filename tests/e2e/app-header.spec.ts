import type { Page } from "@playwright/test";
import {
  answerVisits,
  changeApp,
  makeLong,
  movePackages,
  removeApps,
  storeApps,
} from "./support/apps";
import { expect, test } from "./support/test";
import { expectNoOverflow } from "./support/widths";

test.use({ app: "signed-in" });
test.beforeEach(({ page }) => answerVisits(page));
test.afterEach(({ stack }) => removeApps(stack));

const main = (page: Page) => page.getByRole("main");
const heading = (page: Page, name: string) =>
  main(page).getByRole("heading", { level: 1, name, exact: true });
/** The number of columns that the links have, and the texts of links that a line breaks inside a word. */
const linkLayout = (page: Page) =>
  main(page)
    .locator("ul:has(> li > a)")
    .evaluate((list) => {
      const labels = [...list.querySelectorAll("a bdi")];
      const lines = (label: Element) => new Set([...label.getClientRects()].map(({ y }) => y)).size;
      return {
        columns: new Set([...list.children].map((item) => item.getBoundingClientRect().x)).size,
        broken: labels
          .filter((label) => lines(label) > (label.textContent.match(/[^\s-]+/g) ?? []).length)
          .map(({ textContent }) => textContent),
      };
    });
/** "23 Dec 2026, 13:02 GMT+7", in the time zone of the browser. */
const DATE = String.raw`\d{1,2} \w{3,4} \d{4}, \d{2}:\d{2} GMT\+7`;

test("from the overview to an app: its fields, links and dates, without a hydration error", async ({
  page,
  stack,
}) => {
  await storeApps(stack, 4);
  await changeApp(stack, 2, "stars = 12, forks = 1, licence = 'MIT', topics = '{hiking,offline}'");
  const errors: string[] = [];
  page.on("pageerror", ({ message }) => errors.push(message));
  page.on("console", (message) => message.type() === "error" && errors.push(message.text()));

  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto("/");
  await main(page)
    .getByRole("link", { name: /^app-2 / })
    .click();
  await expect(page).toHaveURL(/\/apps\/octo-labs\/app-2$/);

  const look = async () => {
    await expect(heading(page, "app-2")).toBeVisible();
    for (const text of ["12 stars", "1 fork", "Licence: MIT", "hiking", "Not synced yet"])
      await expect(main(page).getByText(text, { exact: true })).toBeVisible();
    await expect(main(page)).toContainText(new RegExp(`Last commit 14 h ago · ${DATE}`));
  };
  await look();
  await page.reload();
  await look();
  await page.goto("/apps/octo-labs/app-4");
  await expect(main(page)).toContainText(new RegExp(`Synced \\d min ago · ${DATE}`));
  const repository = main(page).getByRole("link", { name: "Repository (opens GitHub)" });
  await expect(repository).toHaveAttribute("href", "https://github.com/octo-labs/app-4");
  await expect(repository).toHaveAttribute("rel", "noopener noreferrer");
  expect(errors).toEqual([]);
});

test("upper and lower case in the address lead to the same page", async ({ page, stack }) => {
  await storeApps(stack, 4);
  await page.goto("/apps/OCTO-Labs/App-4");
  await expect(heading(page, "app-4")).toBeVisible();
});

test("hidden, purged and unknown apps have the same page, which names nothing", async ({
  page,
  stack,
}) => {
  await storeApps(stack, 4);
  await changeApp(stack, 4, "visibility = 'hidden', hidden_at = now()");
  const texts: string[] = [];
  for (const name of ["app-4", "never-there", "%E2%84%AA%00", "a%2Fb"]) {
    await page.goto(`/apps/octo-labs/${name}`);
    await expect(page.getByRole("heading", { level: 1 })).toHaveText("404");
    // The top bar loads it after the page.
    await expect(page.getByText("Not synced yet", { exact: true })).toBeVisible();
    texts.push(await page.locator("body").innerText());
  }
  expect(
    new Set(texts.slice(0, 2).map((text) => text.replace(/app-4|never-there/g, ""))),
  ).toHaveProperty("size", 1);
  expect(texts[0]).not.toContain("A small service");
});

test("Hide app by keyboard goes to the overview, with the focus on its heading, and Undo brings it back", async ({
  page,
  stack,
}) => {
  await storeApps(stack, 6);
  await page.setViewportSize({ width: 1440, height: 900 });
  // Straight to the app, so that the overview has no list yet.
  await page.goto("/apps/octo-labs/app-4");
  await page.getByRole("button", { name: "Actions for octo-labs/app-4" }).focus();
  await page.keyboard.press("Enter");
  await expect(page.getByRole("menuitem").first()).toBeFocused();
  await page.keyboard.press("End");
  await expect(page.getByRole("menuitem", { name: "Hide app" })).toBeFocused();
  await page.keyboard.press("Enter");

  await expect(heading(page, "Overview")).toBeFocused();
  await expect(page).toHaveURL(/\/$/);
  await expect(
    page.getByText("octo-labs/app-4 hidden. It won't sync until you unhide it."),
  ).toBeVisible();
  await expect(main(page).getByText("5 apps", { exact: true })).toBeVisible();
  await expect(main(page).getByRole("link", { name: /^app-4 / })).toHaveCount(0);

  await page.getByRole("button", { name: "Undo" }).click();
  await expect(main(page).getByRole("link", { name: /^app-4 / })).toBeFocused();
  await page.waitForLoadState("networkidle");
  await page.goto("/apps/octo-labs/app-4");
  await expect(heading(page, "app-4")).toBeVisible();
});

for (const from of ["the app page opened directly", "the overview"]) {
  for (const isStored of [false, true]) {
    test(`a hide without an answer, from ${from}, says what the server has: ${isStored ? "hidden" : "not hidden"}`, async ({
      page,
      stack,
    }) => {
      await storeApps(stack, 6);
      await page.setViewportSize({ width: 1440, height: 900 });
      await page.goto(from === "the overview" ? "/" : "/apps/octo-labs/app-4");
      if (from === "the overview") {
        await main(page)
          .getByRole("link", { name: /^app-4 / })
          .click();
      }
      await expect(heading(page, "app-4")).toBeVisible();
      await page.route("**/api/v1/apps/*", async (route) => {
        if (isStored) await route.fetch();
        await route.abort();
      });
      const listAgain = page.waitForResponse(
        (answer) => new URL(answer.url()).pathname === "/api/v1/apps",
      );
      await page.getByRole("button", { name: "Actions for octo-labs/app-4" }).click();
      await page.getByRole("menuitem", { name: "Hide app" }).click();
      await (await listAgain).finished();

      const [done, failed] = [
        page.getByText(/^octo-labs\/app-4 hidden/),
        page.getByText(/^Couldn't hide/),
      ];
      await expect(isStored ? failed : done).toHaveCount(0);
      // The message from before the answer fades while the same one comes again.
      await expect(isStored ? done : failed).toHaveCount(1);
      const count = isStored ? "5 apps" : "6 apps";
      await expect(main(page).getByText(count, { exact: true })).toBeVisible();
    });
  }
}

test("Undo after a hide shows the app in a list of 200", async ({ page, stack }) => {
  await storeApps(stack, 200);
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto("/apps/octo-labs/app-151");
  await page.getByRole("button", { name: "Actions for octo-labs/app-151" }).click();
  await page.getByRole("menuitem", { name: "Hide app" }).click();
  await expect(heading(page, "Overview")).toBeFocused();

  await page.getByRole("button", { name: "Undo" }).click();

  const link = page.getByRole("link", { name: /^app-151 / });
  // Where the server has it, not where the browser would put it for now.
  await expect(page.getByRole("row").filter({ has: link })).toHaveAttribute(
    "aria-rowindex",
    /^1\d\d$/,
  );
  await expect(link).toBeFocused();
  await expect(link).toBeInViewport();
});

test("Back after a hide does not lead to the app again", async ({ page, stack }) => {
  await storeApps(stack, 4);
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto("/settings/appearance");
  await page.getByRole("link", { name: "Overview", exact: true }).click();
  await main(page)
    .getByRole("link", { name: /^app-2 / })
    .click();
  await expect(heading(page, "app-2")).toBeVisible();
  await page.getByRole("button", { name: "Actions for octo-labs/app-2" }).click();
  await page.getByRole("menuitem", { name: "Hide app" }).click();
  await expect(heading(page, "Overview")).toBeFocused();

  await page.goBack();

  await expect(page).toHaveURL(/\/$/);
  await expect(heading(page, "Overview")).toBeVisible();
  await expect(main(page).getByText("3 apps", { exact: true })).toBeVisible();
  await page.goBack();
  await expect(page).toHaveURL(/\/settings\/appearance$/);
});

test("a hide whose answer comes before an older overview does not bring the app back", async ({
  page,
  stack,
}) => {
  await storeApps(stack, 6);
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto("/apps/octo-labs/app-4");
  const actions = page.getByRole("button", { name: "Actions for octo-labs/app-4" });
  await expect(actions).toBeVisible();

  // The server reads the overview first, then stores the hide, and the overview arrives last.
  const { promise: isRead, resolve: read } = Promise.withResolvers<undefined>();
  const { promise: isHidden, resolve: hidden } = Promise.withResolvers<undefined>();
  await page.route(
    (url) => url.pathname === "/" && url.searchParams.has("_rsc"),
    async (route) => {
      const answer = await route.fetch();
      read(undefined);
      await isHidden;
      await route.fulfill({ response: answer });
    },
  );
  await page.route("**/api/v1/apps/*", async (route) => {
    await isRead;
    const answer = await route.fetch();
    await route.fulfill({ response: answer });
    hidden(undefined);
  });
  await actions.click();
  await page.getByRole("menuitem", { name: "Hide app" }).click();

  await expect(heading(page, "Overview")).toBeVisible();
  await expect(main(page).getByText("5 apps", { exact: true })).toBeVisible();
  await expect(main(page).getByRole("link", { name: /^app-4 / })).toHaveCount(0);
});

test("the longest names and texts fit at every width, also with text of 200%", async ({
  page,
  stack,
}) => {
  await storeApps(stack, 6);
  const name = await makeLong(stack, 6);
  await page.goto(`/apps/octo-labs/${name}`);
  await expect(heading(page, name)).toBeVisible();
  await expectNoOverflow(page);
  await page.evaluate(() => (document.documentElement.style.fontSize = "200%"));
  await expectNoOverflow(page);
});

test("the links stand in two columns on a phone, and in one where a word would not fit", async ({
  page,
  stack,
}) => {
  await storeApps(stack, 6);
  await page.setViewportSize({ width: 320, height: 900 });
  await page.goto("/apps/octo-labs/app-6");
  await expect(main(page).getByRole("link", { name: /^Live site/ })).toBeVisible();
  expect(await linkLayout(page)).toEqual({ columns: 2, broken: [] });
  await page.setViewportSize({ width: 767, height: 900 });
  expect(await linkLayout(page)).toEqual({ columns: 2, broken: [] });

  await page.setViewportSize({ width: 320, height: 900 });
  await page.evaluate(() => (document.documentElement.style.fontSize = "200%"));
  expect(await linkLayout(page)).toEqual({ columns: 1, broken: [] });
});

test("a last sync that failed names the reason", async ({ page, stack }) => {
  await storeApps(stack, 6);
  await changeApp(stack, 6, "consecutive_failures = 1, last_error_code = 'github_error'");
  await page.goto("/apps/octo-labs/app-6");
  await expect(main(page).getByText("Last sync failed: GitHub returned an error.")).toBeVisible();
  await expect(main(page)).not.toContainText(/\b50\d\b/);
});

test("an app that cannot be read: the page says so, and Retry shows it", async ({
  page,
  stack,
}) => {
  await storeApps(stack, 4);
  await movePackages(stack, "away");
  try {
    await page.goto("/apps/octo-labs/app-4");
    await expect(main(page)).toContainText(
      "Couldn't load octo-labs/app-4. Your data is safe — this is a display error.",
    );
    await page.getByRole("button", { name: "Retry" }).click();
    await expect(page.getByRole("button", { name: "Retry" })).not.toHaveAttribute("aria-busy");
    await expect(heading(page, "app-4")).toHaveCount(0);
  } finally {
    await movePackages(stack, "back");
  }
  await page.getByRole("button", { name: "Retry" }).click();
  await expect(heading(page, "app-4")).toBeVisible();
  await expect(main(page)).toBeFocused();
  await expect(page.getByRole("button", { name: "Retry" })).toHaveCount(0);
});
