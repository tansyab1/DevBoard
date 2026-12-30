import type { Page } from "@playwright/test";
import {
  addItem,
  answerItems,
  forgetSync,
  hideFirstApp,
  LONGEST_LOGIN,
  ODD_TITLES,
  removeInbox,
  storeInbox,
} from "./support/inbox";
import { answerVisits } from "./support/apps";
import { expect, test } from "./support/test";
import { expectNoOverflow } from "./support/widths";
import { expectNoAxeViolations } from "@/tests/a11y/support/axe";

test.use({ app: "signed-in" });

/** R-028: the five widths of the skeletons, and the limit for what moves while the list loads. */
const WIDTHS = [320, 767, 768, 1024, 1440] as const;
const MOST_SHIFT = 0.1;
const HEIGHT = 900;
/** Where the place is lost if anything is not ready yet. */
const SLOW_MS = 700;

test.beforeEach(({ page }) => answerVisits(page));
test.afterEach(({ stack }) => removeInbox(stack));

const rows = (page: Page) => page.locator("[data-item]");
const main = (page: Page) => page.getByRole("main");
const count = (page: Page, text: string) => main(page).getByText(text, { exact: true }).first();
const loadMore = (page: Page) => page.getByRole("button", { name: "Load more" });

/** The number of the first item that shows below the top bar, and its place. */
const firstInView = (page: Page) =>
  page.evaluate(() => {
    const bars = parseFloat(getComputedStyle(document.documentElement).scrollPaddingTop);
    const found = [...document.querySelectorAll<HTMLElement>("[data-item]")].find(
      (row) => row.getBoundingClientRect().bottom > bars,
    );
    const number = /#(\d+)/.exec(found?.innerText ?? "")?.[1];
    return { number: Number(number), top: Math.round(found?.getBoundingClientRect().top ?? NaN) };
  });

async function loadAll(page: Page, all: number) {
  for (let loaded = 50; loaded < all; loaded += 50) {
    await loadMore(page).click();
    const first = page.getByRole("link", { name: `Item ${loaded + 1} that` });
    await expect(first).toBeFocused();
    await expect(first).toBeInViewport();
  }
  await expect(loadMore(page)).toHaveCount(0);
}

/** Slows down every answer of the API with a further page. */
const slowPages = (page: Page) =>
  page.route(/inbox-items\?.*cursor=/, async (route) => {
    await new Promise((resolve) => setTimeout(resolve, SLOW_MS));
    await route.continue();
  });

test("260 items: pages by the button, a window of rows, and no gap between them", async ({
  page,
  stack,
}) => {
  await storeInbox(stack, 260);
  await page.goto("/inbox");
  await expect(count(page, "260 items")).toBeVisible();
  await expect(rows(page)).toHaveCount(50);
  await expect(page.getByRole("link", { name: "260 items waiting" })).toBeVisible();
  await loadAll(page, 260);

  await expect.poll(() => rows(page).count()).toBeLessThan(60);
  const seen = new Set<number>();
  await page.evaluate(() => window.scrollTo(0, 0));
  for (;;) {
    const view = await page.evaluate(() => {
      const list = [...document.querySelectorAll<HTMLElement>("[data-item]")];
      const shown = list
        .map((row) => ({ row, place: row.getBoundingClientRect() }))
        .filter(({ place }) => place.bottom > 0 && place.top < window.innerHeight);
      const { scrollHeight } = document.documentElement;
      return {
        positions: shown.map(({ row }) => Number(row.getAttribute("aria-posinset"))),
        gaps: shown.slice(1).map(({ place }, index) => {
          const above = shown[index]?.place.bottom ?? NaN;
          return Math.round(place.top - above);
        }),
        isEnd: window.scrollY + window.innerHeight >= scrollHeight - 1,
      };
    });
    view.positions.forEach((position) => seen.add(position));
    expect(view.gaps.every((gap) => gap === 0)).toBe(true);
    if (view.isEnd) break;
    await page.evaluate(() => window.scrollBy(0, window.innerHeight / 2));
    // The window follows in the next frames.
    await page.waitForFunction(() => {
      const bottom = window.innerHeight - 1;
      return document.elementFromPoint(window.innerWidth / 2, bottom - 120)?.closest("main");
    });
    await expect
      .poll(() =>
        page.evaluate(() =>
          [...document.querySelectorAll("[data-item]")].some((row) => {
            const { top, bottom } = row.getBoundingClientRect();
            return top <= 450 && bottom >= 450;
          }),
        ),
      )
      .toBe(true);
  }
  expect(seen.size).toBe(260);
});

for (const width of [375, 1440]) {
  test(`a reload far down the list keeps the place, also with slow pages, at ${width} px`, async ({
    page,
    stack,
  }) => {
    await storeInbox(stack, 160);
    await page.setViewportSize({ width, height: HEIGHT });
    await page.goto("/inbox");
    await loadAll(page, 160);
    await page.evaluate(() => window.scrollBy(0, -700));
    await page.waitForTimeout(600); // Longer than the pause before the place is kept.
    const before = await firstInView(page);
    expect(before.number).toBeGreaterThan(100);

    await slowPages(page);
    for (let time = 0; time < 2; time += 1) {
      await page.reload();
      await expect.poll(() => firstInView(page)).toEqual(before);
      // It stays there when everything has come.
      await page.waitForTimeout(SLOW_MS);
      expect(await firstInView(page)).toEqual(before);
    }

    await page.unroute(/inbox-items\?.*cursor=/);
    await page
      .getByRole("navigation", { name: "Primary" })
      .getByRole("link", { name: "Settings" })
      .click();
    await expect(page.getByRole("heading", { level: 1, name: "Settings" })).toBeVisible();
    await page.goBack();
    await expect.poll(() => firstInView(page)).toEqual(before);
  });
}

test("the filters combine in the address, and a reload and Back keep them", async ({
  page,
  stack,
}) => {
  await storeInbox(stack, 60);
  await page.goto("/inbox");
  await expect(count(page, "60 items")).toBeVisible();
  const filters = page.getByRole("group", { name: "Filters" });

  await filters.getByRole("radio", { name: "PRs" }).click();
  await expect(count(page, "20 items")).toBeVisible();
  await filters.getByRole("switch", { name: "First-time contributors only" }).click();
  await expect(count(page, "4 items")).toBeVisible();
  await filters.getByRole("button", { name: "App All apps" }).click();
  await page.getByRole("combobox", { name: "Find an app" }).fill("app-1");
  await page.keyboard.press("Enter");
  await expect(page).toHaveURL(/\?app=[\da-f-]{36}&type=pull_request&first=true$/);
  await expect(filters.getByRole("button", { name: "App app-1" })).toBeFocused();
  // Items 12, 24, 48 and 60. Nobody knows who wrote 36.
  await expect(count(page, "4 items")).toBeVisible();
  await expect(page.locator("[aria-live=polite]").filter({ hasText: "4 items" })).toHaveCount(1);

  await page.reload();
  await expect(filters.getByRole("button", { name: "App app-1" })).toBeVisible();
  await expect(filters.getByRole("radio", { name: "PRs" })).toBeChecked();
  await expect(rows(page)).toHaveCount(4);
  await page.goBack();
  await page.goBack();
  await expect(count(page, "20 items")).toBeVisible();
  await expect(
    filters.getByRole("switch", { name: "First-time contributors only" }),
  ).not.toBeChecked();

  await page.goto("/inbox?app=nonsense&type=PRs&first=yes&other=1");
  await expect(count(page, "60 items")).toBeVisible();
  await page.goto("/inbox?app=00000000-0000-4000-8000-000000000000&other=1");
  await expect(page.getByRole("heading", { name: "No items match these filters." })).toBeVisible();
  await page.getByRole("button", { name: "Clear filters" }).click();
  await expect(count(page, "60 items")).toBeVisible();
  await expect(page).toHaveURL(/\/inbox\?other=1$/);
  await expect(filters.getByRole("button", { name: "App All apps" })).toBeFocused();
});

test("nothing moves while the list loads, at the five widths", async ({
  page,
  stack,
  browserName,
}) => {
  test.skip(browserName !== "chromium", "Only Chromium measures the shift.");
  await storeInbox(stack, 60);
  await page.addInitScript(() => {
    const total = window as unknown as { shift: number };
    total.shift = 0;
    new PerformanceObserver((list) => {
      for (const entry of list.getEntries()) {
        total.shift += (entry as unknown as { value: number }).value;
      }
    }).observe({ type: "layout-shift", buffered: true });
  });
  // The server gives no list with this address, so the browser asks, and the skeletons show.
  await page.route(/inbox-items\?/, async (route) => {
    await new Promise((resolve) => setTimeout(resolve, SLOW_MS));
    await route.continue();
  });
  for (const width of WIDTHS) {
    await page.setViewportSize({ width, height: HEIGHT });
    await page.goto("/inbox");
    await expect(rows(page)).toHaveCount(50);
    await page.waitForTimeout(500);
    const first = await page.evaluate(() => (window as unknown as { shift: number }).shift);
    // A changed filter shows the skeletons too.
    await page.evaluate(() => window.history.pushState(null, "", "/inbox?type=issue"));
    await expect(page.locator("[data-slot=inbox-item-skeleton]")).toHaveCount(8);
    await expect(rows(page)).toHaveCount(40);
    const all = await page.evaluate(() => (window as unknown as { shift: number }).shift);
    test.info().annotations.push({ type: "shift", description: `${width} px: ${first}, ${all}` });
    expect(all, `at ${width} px`).toBeLessThan(MOST_SHIFT);
  }
});

test("foreign text stays text, and no width overflows, also with large text", async ({
  page,
  stack,
}) => {
  await storeInbox(stack, 20);
  await page.goto("/inbox");
  await expect(count(page, "20 items")).toBeVisible();
  for (const title of Object.values(ODD_TITLES)) {
    await expect(main(page).getByText(title, { exact: true })).toHaveCount(1);
  }
  await expect(main(page).getByText(LONGEST_LOGIN).first()).toBeVisible();
  await expect(page).toHaveTitle(/Inbox/);
  const links = await rows(page)
    .getByRole("link")
    .evaluateAll((all) => all.map((link) => (link as HTMLAnchorElement).href));
  expect(links).toHaveLength(40);
  expect(links.every((href) => href.startsWith("https://github.com/octo-labs/"))).toBe(true);

  await expectNoOverflow(page);
  await page.evaluate(() => (document.documentElement.style.fontSize = "200%"));
  await expectNoOverflow(page);
});

test("on a phone the filters are in a sheet", async ({ page, stack }) => {
  await storeInbox(stack, 60);
  await page.setViewportSize({ width: 320, height: 640 });
  await page.goto("/inbox?type=issue");
  await expect(count(page, "40 items")).toBeVisible();
  await page.getByRole("button", { name: "Filters, 1 applied" }).click();
  const sheet = page.getByRole("dialog", { name: "Filters" });
  await sheet.getByRole("switch", { name: "First-time contributors only" }).click();
  await sheet.getByRole("button", { name: "App All apps" }).click();
  await page.getByRole("option", { name: /^app-1/ }).click();
  await expect(sheet.getByRole("button", { name: "App app-1" })).toBeVisible();
  await sheet.getByRole("button", { name: "Show 0 items" }).click();
  await expect(page.getByRole("button", { name: "Filters, 3 applied" })).toBeFocused();
  await expect(page.getByRole("heading", { name: "No items match these filters." })).toBeVisible();
});

for (const all of [90, 160]) {
  test(`${all} items: what is read stays in place when items above it leave`, async ({
    page,
    stack,
  }) => {
    await storeInbox(stack, all);
    await page.clock.install();
    await page.goto("/inbox");
    await loadAll(page, all);
    await page.evaluate(() => window.scrollBy(0, -900));
    await page.waitForTimeout(300);
    const before = await firstInView(page);
    await answerItems(stack, [1, 10, 11, before.number - 1]);
    // The list is old after a minute, and loads again when the owner comes back to the tab.
    await page.clock.fastForward(61_000);
    await page.evaluate(() =>
      document.dispatchEvent(new Event("visibilitychange", { bubbles: true })),
    );

    await expect(count(page, `${all - 4} items`)).toBeVisible();
    expect(await firstInView(page)).toEqual(before);
    await page.waitForTimeout(300);
    expect(await firstInView(page)).toEqual(before);
  });
}

/** The page asks again after a minute. */
const nextMinute = (page: Page) => page.clock.fastForward(61_000);

test("a page that stays open follows the syncs, and the focus stays or goes to the next item", async ({
  page,
  stack,
}) => {
  await storeInbox(stack, 0);
  await page.clock.install();
  await page.goto("/inbox");
  await expect(page.getByRole("heading", { name: "All caught up" })).toBeVisible();
  for (const [number, hours] of [
    [1, 9],
    [2, 8],
    [3, 7],
  ] as const)
    await addItem(stack, number, hours);
  await nextMinute(page);
  await expect(count(page, "3 items")).toBeVisible();
  await expect(page.getByText("All caught up")).toHaveCount(0);
  await expect(page.getByRole("link", { name: "3 items waiting" })).toBeVisible();

  const second = page.getByRole("link", { name: "Item 2 that" });
  await second.focus();
  await addItem(stack, 4, 1);
  await nextMinute(page);
  await expect(rows(page)).toHaveCount(4);
  await expect(second).toBeFocused();

  await answerItems(stack, [2]);
  await nextMinute(page);
  await expect(rows(page)).toHaveCount(3);
  await expect(page.getByRole("link", { name: "Item 3 that" })).toBeFocused();
  await expect(page.locator("main p[aria-live=polite]")).toBeEmpty();

  await hideFirstApp(stack);
  await nextMinute(page);
  await expect(page.getByRole("heading", { name: "All caught up" })).toBeVisible();
  await expect(page.getByRole("heading", { level: 1 })).toBeFocused();
});

test("a row that had the focus before the scripts came gives it to the next one when it leaves", async ({
  page,
  stack,
}) => {
  await storeInbox(stack, 12);
  await page.clock.install();
  const { promise: released, resolve: release } = Promise.withResolvers<void>();
  await page.route("**/_next/static/chunks/*.js", async (route) => {
    await released;
    return route.continue();
  });
  await page.goto("/inbox", { waitUntil: "commit" });
  const row = page.getByRole("link", { name: "Item 6 that" });
  await row.focus();
  await expect(row).toBeFocused();
  release();
  await page.waitForLoadState();
  // React has the list only now.
  await expect
    .poll(() =>
      rows(page)
        .first()
        .evaluate((element) => Object.keys(element).some((key) => key.startsWith("__react"))),
    )
    .toBe(true);
  await expect(row).toBeFocused();

  await answerItems(stack, [6]);
  await nextMinute(page);
  await expect(rows(page)).toHaveCount(11);
  await expect(page.getByRole("link", { name: "Item 7 that" })).toBeFocused();
});

for (const all of [90, 160]) {
  test(`${all} items: what is read stays in place when items come above it and an app is hidden`, async ({
    page,
    stack,
  }) => {
    await storeInbox(stack, all);
    await page.clock.install();
    await page.goto("/inbox");
    await loadAll(page, all);
    await page.evaluate(() => window.scrollBy(0, -900));
    await page.waitForTimeout(300);
    let before = await firstInView(page);
    // The app that goes must not have the row that is read.
    if (before.number % 6 === 0) {
      await page.evaluate(() => window.scrollBy(0, -100));
      await page.waitForTimeout(300);
      before = await firstInView(page);
    }
    expect(before.number % 6).not.toBe(0);

    for (const number of [901, 902]) await addItem(stack, number, 900);
    await nextMinute(page);
    await expect(count(page, `${all + 2} items`)).toBeVisible();
    await page.waitForTimeout(300);
    expect(await firstInView(page)).toEqual(before);

    await hideFirstApp(stack);
    await nextMinute(page);
    await expect(count(page, `${all - Math.floor(all / 6)} items`)).toBeVisible();
    await page.waitForTimeout(300);
    expect(await firstInView(page)).toEqual(before);
  });
}

test("an old list stays below the message while it cannot load, and Retry brings the new one", async ({
  page,
  stack,
}) => {
  await storeInbox(stack, 3);
  await page.clock.install();
  await page.goto("/inbox");
  await expect(rows(page)).toHaveCount(3);
  await page.route(/api\/v1\/inbox-items/, (route) => route.abort());
  await nextMinute(page);
  const alert = main(page).getByRole("alert");
  // Between its tries, the page waits for seconds.
  await expect(async () => {
    await page.clock.fastForward(10_000);
    await expect(alert).toBeVisible({ timeout: 500 });
  }).toPass();
  await expect(alert).toContainText("Couldn't load the inbox.");
  await expect(rows(page)).toHaveCount(3);

  await page.unroute(/api\/v1\/inbox-items/);
  await addItem(stack, 4, 1);
  await alert.getByRole("button", { name: "Retry" }).click();
  await expect(rows(page)).toHaveCount(4);
  await expect(alert).toHaveCount(0);
});

test("the message of a failed 'Load more' shows beside the button, and stays while the list reloads", async ({
  page,
  stack,
}) => {
  await storeInbox(stack, 60);
  await page.clock.install();
  await page.goto("/inbox");
  await page.route(/inbox-items\?.*cursor=/, (route) => route.abort());
  await loadMore(page).click();
  const alert = main(page).getByRole("alert");
  await expect(async () => {
    await page.clock.fastForward(10_000);
    await expect(alert).toBeVisible({ timeout: 500 });
  }).toPass();
  await expect(alert).toBeInViewport();
  await expect(loadMore(page)).toBeInViewport();
  await expectNoAxeViolations(page);

  const reload = page.waitForResponse(/api\/v1\/inbox-items/);
  await nextMinute(page);
  await reload;
  await expect(alert).toBeInViewport();

  await page.unroute(/inbox-items\?.*cursor=/);
  await alert.getByRole("button", { name: "Retry" }).click();
  await expect(page.getByRole("link", { name: "Item 51 that" })).toBeFocused();
  await expect(alert).toHaveCount(0);
  await expect(rows(page)).toHaveCount(60);
});

test("All caught up, but not while an app was never synced", async ({ page, stack }) => {
  await storeInbox(stack, 0);
  await page.goto("/inbox");
  await expect(page.getByRole("heading", { name: "All caught up" })).toBeVisible();
  await expect(
    main(page).getByText(/^No community issues .* Last synced \d+ min ago\.$/),
  ).toBeVisible();

  await forgetSync(stack);
  for (const search of ["", "?dismissed=true", "?type=issue"]) {
    await page.goto(`/inbox${search}`);
    await expect(main(page).getByText("Not synced yet")).toBeVisible();
    await expect(page.getByText("0 items", { exact: true })).toHaveCount(0);
    await expect(page.getByText("No items match these filters.")).toHaveCount(0);
  }
  await expect(page.getByText("All caught up")).toHaveCount(0);
});
