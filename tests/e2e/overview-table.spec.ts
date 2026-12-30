import type { Page } from "@playwright/test";
import { closePullRequest, removeApp, removeApps, storeApps } from "./support/apps";
import { expect, test } from "./support/test";
import { expectNoOverflow } from "./support/widths";

test.use({ app: "signed-in" });

const HEIGHT = 900;
/** In px. */
const STEP = 150;
/** The top bar with its line, and with the header row below it (accessibility.md §2). */
const TOP_BAR = 49;
const BARS = 85;
/** ux-spec.md S2: the description of a flagged row is never narrower. */
const NARROWEST_DESCRIPTION = 144;

/** A name in the part of the table that is only for long lists. */
const LONG_LIST_CODE = "shouldAdjustScrollPositionOnItemSizeChange";

const COMPACT = ["App", "Status", "Latest release", "PRs / issues", "Last commit"];
const WIDE = [
  ...["App", "Status", "Attention", "Latest release", "Open issues", "PRs to review"],
  "Last commit",
];

test.afterEach(({ stack }) => removeApps(stack));

const table = (page: Page) => page.getByRole("table");
const headers = async (page: Page) =>
  (await page.getByRole("columnheader").allInnerTexts()).slice(0, -1);

/**
 * The first row that is whole below the bars: its app, and where it is. For a moment after a jump, a long
 * list has no row in the window yet. The index is NaN then.
 */
const firstWholeRow = (page: Page) =>
  page.evaluate((bars) => {
    const rows = [...document.querySelectorAll<HTMLElement>("tr[data-index]")];
    const row = rows.find((each) => {
      const { top } = each.getBoundingClientRect();
      return top >= bars && top < window.innerHeight;
    });
    return { index: Number(row?.dataset.index), top: row?.getBoundingClientRect().top ?? -1 };
  }, BARS);
const topOf = (page: Page, index: number) =>
  page.evaluate(
    (number) =>
      document.querySelector(`tr[data-index="${number}"]`)?.getBoundingClientRect().top ?? -1,
    index,
  );

test("every field at every width, and no width overflows", async ({ page, stack }) => {
  await storeApps(stack, 60);
  await page.goto("/");
  // React leaves a second, hidden text outside `main` until it has moved what was streamed.
  await expect(page.getByRole("main").getByText("60 apps", { exact: true })).toBeVisible();
  await expectNoOverflow(page);

  for (const [width, columns] of [
    [768, COMPACT],
    [1024, COMPACT],
    [1439, COMPACT],
    [1440, WIDE],
    [1920, WIDE],
  ] as const) {
    await page.setViewportSize({ width, height: HEIGHT });
    expect(await headers(page), `at ${width} px`).toEqual(columns);

    // PR #42 has waited 10 days, with a long description, a long tag and a status of .devboard.yml.
    const row = page.getByRole("row").filter({ hasText: "octo-labs/app-57" });
    const text = await row.innerText();
    for (const part of ["app-57", "release-candidate-2026-12-29-build-000123456", "3 d ago"])
      expect(text).toContain(part);
    expect(text).toContain("A small service that keeps the notes");
    expect(text).toContain("Needs attention");
    expect(text).toMatch(columns === WIDE ? /1,467\s+1\b/ : /1 PR\s+1,467 issues/);
    const description = await row.getByText("A small service").boundingBox();
    const cell = await row.getByRole("rowheader").boundingBox();
    expect((cell?.width ?? 0) - 16).toBeGreaterThanOrEqual(NARROWEST_DESCRIPTION);
    expect(description?.width).toBeGreaterThan(0);

    // No text runs out of its cell.
    const wide = await page.evaluate(() =>
      [...document.querySelectorAll<HTMLElement>("tr[data-index] > *, thead th")]
        .filter((element) => element.scrollWidth > element.clientWidth + 1)
        .map((element) => element.innerText),
    );
    expect(wide, `at ${width} px`).toEqual([]);
  }

  for (const width of [320, 767]) {
    await page.setViewportSize({ width, height: HEIGHT });
    await expect(table(page)).toBeHidden();
  }
});

test("at 200% text the layout follows the room in rem", async ({ page, stack }) => {
  await storeApps(stack, 60);
  await page.setViewportSize({ width: 1440, height: HEIGHT });
  await page.goto("/");
  await expect(table(page)).toBeVisible();

  await page.evaluate(() => (document.documentElement.style.fontSize = "200%"));

  await expect(table(page)).toBeHidden();
  await expectNoOverflow(page);
});

test("missing values and a failed sync have a text", async ({ page, stack }) => {
  await storeApps(stack, 60);
  await page.goto("/");

  const bare = page.getByRole("row").filter({ hasText: "octo-labs/app-13" });
  for (const text of ["No description", "No releases", "No commits"])
    await expect(bare).toContainText(text);
  await expect(page.getByRole("row").filter({ hasText: "octo-labs/app-16" })).toContainText(
    "Sync failed",
  );
  await expect(page.getByRole("row").filter({ hasText: "octo-labs/app-15" })).toContainText(
    "Not synced yet",
  );
});

test("the visit is stored once, with the number of apps", async ({ page, stack }) => {
  await storeApps(stack, 7);
  const sent: unknown[] = [];
  page.on("request", (request) => {
    if (request.url().endsWith("/api/v1/usage-events")) sent.push(request.postDataJSON());
  });
  const answered = page.waitForResponse("**/api/v1/usage-events");
  await page.goto("/");

  expect((await answered).status()).toBe(204);
  await page.getByRole("link", { name: /^app-1 / }).hover();
  expect(sent).toEqual([
    {
      event: "overview_viewed",
      fields: { appCount: 7, renderMs: expect.any(Number) as unknown },
    },
  ]);
});

test("the header row stays under the top bar, and rows stay in place when others grow", async ({
  page,
  stack,
}) => {
  await storeApps(stack, 200);
  await page.setViewportSize({ width: 1440, height: HEIGHT });
  await page.goto("/");
  await expect(table(page)).toHaveAttribute("aria-rowcount", "201");
  expect(await page.locator("tr[data-index]").count()).toBeLessThan(60);

  await page.evaluate(() => window.scrollTo({ top: 5_000, behavior: "instant" }));
  await expect.poll(async () => (await firstWholeRow(page)).index).toBeGreaterThan(50);
  expect((await page.locator("thead").boundingBox())?.y).toBe(TOP_BAR);

  const before = await firstWholeRow(page);
  // Like the stale banner, which appears above the list.
  await page.evaluate(() => {
    const banner = document.createElement("div");
    banner.style.height = "56px";
    document.querySelector("main")?.prepend(banner);
  });
  await expect
    .poll(async () => Math.abs((await topOf(page, before.index)) - before.top))
    .toBeLessThanOrEqual(1);

  // The row behind the bars gets a longer text. A row that is partly in sight may grow downwards.
  await page.evaluate(([top, bars]) => window.scrollBy({ top: top - bars, behavior: "instant" }), [
    before.top,
    BARS,
  ] as const);
  await expect.poll(async () => Math.abs((await topOf(page, before.index)) - BARS)).toBeLessThan(1);
  await page.evaluate((index) => {
    const cell = document.querySelector<HTMLElement>(`tr[data-index="${index}"] > td`);
    if (cell) cell.style.height = "150px";
  }, before.index - 1);
  await expect
    .poll(() =>
      page.evaluate(
        (index) => document.querySelector<HTMLElement>(`tr[data-index="${index}"]`)?.offsetHeight,
        before.index - 1,
      ),
    )
    .toBeGreaterThanOrEqual(150);
  await expect
    .poll(async () => Math.abs((await topOf(page, before.index)) - BARS))
    .toBeLessThanOrEqual(1);
});

test("a short list stays in place too, and loads no code for long ones", async ({
  page,
  stack,
}) => {
  await storeApps(stack, 60);
  await page.setViewportSize({ width: 1440, height: HEIGHT });
  const scripts: Promise<string>[] = [];
  page.on("response", (answer) => {
    if (answer.url().endsWith(".js")) scripts.push(answer.text());
  });
  await page.goto("/", { waitUntil: "networkidle" });
  await expect(page.locator("tr[data-index]")).toHaveCount(60);
  const texts = await Promise.all(scripts);
  expect(texts.length).toBeGreaterThan(5);
  expect(texts.filter((text) => text.includes(LONG_LIST_CODE))).toEqual([]);
  await page.evaluate(() => window.scrollTo({ top: 1_500, behavior: "instant" }));
  const before = await firstWholeRow(page);
  expect(before.index).toBeGreaterThan(5);

  await page.evaluate(() => {
    const banner = document.createElement("div");
    banner.style.height = "56px";
    document.querySelector("main")?.prepend(banner);
  });

  await expect
    .poll(async () => Math.abs((await topOf(page, before.index)) - before.top))
    .toBeLessThanOrEqual(1);
});

test("a long list keeps its place when its part comes late", async ({ page, stack }) => {
  await storeApps(stack, 200);
  let release = () => undefined as void;
  const released = new Promise<void>((resolve) => (release = resolve));
  let isHeld = false;
  await page.route("**/_next/static/chunks/*.js", async (route) => {
    const answer = await route.fetch();
    if ((await answer.text()).includes(LONG_LIST_CODE)) {
      isHeld = true;
      await released;
    }
    return route.fulfill({ response: answer });
  });
  await page.goto("/", { waitUntil: "commit" });
  await expect(table(page)).toHaveAttribute("aria-rowcount", "201");
  await expect.poll(() => isHeld).toBe(true);
  await page.evaluate(() => window.scrollTo({ top: 5_000, behavior: "instant" }));

  release();

  await expect.poll(async () => (await firstWholeRow(page)).index).toBeGreaterThan(50);
  expect(await page.evaluate(() => window.scrollY)).toBeGreaterThan(4_900);
});

test("a long list shows all rows if its part does not load", async ({ page, stack }) => {
  await storeApps(stack, 120);
  const refused: string[] = [];
  await page.route("**/_next/static/chunks/*.js", async (route) => {
    const answer = await route.fetch();
    if ((await answer.text()).includes(LONG_LIST_CODE)) {
      refused.push(route.request().url());
      return route.abort();
    }
    return route.fulfill({ response: answer });
  });
  await page.goto("/");

  await expect(page.locator("tr[data-index]")).toHaveCount(120);
  expect(refused.length).toBeGreaterThan(0);
  await page.getByRole("link", { name: /^app-120 / }).focus();
  await expect(page.getByRole("link", { name: /^app-120 / })).toBeInViewport();
});

test("Tab and Shift+Tab reach all 200 rows in order", async ({ page, stack, browserName }) => {
  await storeApps(stack, 200);
  await page.setViewportSize({ width: 768, height: HEIGHT });
  await page.goto("/");
  await expect(table(page)).toBeVisible();
  await page.getByRole("link", { name: "Skip to main content" }).focus();

  /** The rows in the order in which the focus came to them. */
  const walk = async (key: string, end: number) => {
    const rows: number[] = [];
    for (let presses = 0; presses < 1_500 && rows.at(-1) !== end; presses += 1) {
      await page.keyboard.press(key);
      const index = await page.evaluate(() =>
        Number(document.activeElement?.closest<HTMLElement>("[data-index]")?.dataset.index ?? -1),
      );
      if (index >= 0 && index !== rows.at(-1)) rows.push(index);
    }
    return rows;
  };
  const all = Array.from({ length: 200 }, (_, index) => index);
  // Safari reaches links with Alt.
  const alt = browserName === "webkit" ? "Alt+" : "";

  expect(await walk(`${alt}Tab`, 199)).toEqual(all);
  expect((await walk(`${alt}Shift+Tab`, 0)).filter((index) => index < 199)).toEqual(
    all.slice(0, -1).toReversed(),
  );
});

const focusedRow = (page: Page) =>
  page.evaluate(() =>
    Number(document.activeElement?.closest<HTMLElement>("[data-index]")?.dataset.index ?? -1),
  );

for (const count of [100, 101, 200])
  test(`the focus enters ${count} rows at the first or the last one, wherever the page is`, async ({
    page,
    stack,
    browserName,
  }) => {
    await storeApps(stack, count);
    await page.setViewportSize({ width: 1440, height: HEIGHT });
    await page.goto("/", { waitUntil: "networkidle" });
    await expect(table(page)).toHaveAttribute("aria-rowcount", String(count + 1));
    await page.evaluate(() => {
      const [before, after] = [document.createElement("button"), document.createElement("button")];
      before.id = "before";
      after.id = "after";
      document.querySelector("table")?.before(before);
      document.querySelector("table")?.after(after);
    });
    const middle = async () => {
      await page.evaluate(() =>
        window.scrollTo({ top: document.body.scrollHeight / 2, behavior: "instant" }),
      );
      await expect.poll(async () => (await firstWholeRow(page)).index).toBeGreaterThan(30);
    };
    const enter = async (from: string, key: string) => {
      await page.evaluate((id) => {
        document.getElementById(id)?.focus({ preventScroll: true });
      }, from);
      // The sort buttons of the header row come before the first row.
      for (let presses = 0; presses < 12 && (await focusedRow(page)) < 0; presses += 1)
        await page.keyboard.press(browserName === "webkit" ? `Alt+${key}` : key);
      return focusedRow(page);
    };

    const walk = async () => {
      await middle();
      expect(await enter("before", "Tab")).toBe(0);
      await expect(page.locator(":focus")).toBeInViewport();
      await middle();
      expect(await enter("after", "Shift+Tab")).toBe(count - 1);
      await expect(page.locator(":focus")).toBeInViewport();
    };
    // Scrolls up into rows that were not shown yet. A step is shorter than the rows that the list holds
    // above the view, so each row is measured before it shows, and nothing may move but by the step.
    const scrollUpKeeps = async (row: () => number | Promise<number>) => {
      for (let step = 0; step < 12; step += 1) {
        const index = await row();
        const top = await topOf(page, index);
        await page.evaluate(async (by) => {
          window.scrollBy({ top: -by, behavior: "instant" });
          for (let frame = 0; frame < 5; frame += 1) await new Promise(requestAnimationFrame);
        }, STEP);
        expect(
          Math.abs((await topOf(page, index)) - top - STEP),
          `row ${index}`,
        ).toBeLessThanOrEqual(1);
      }
    };

    await middle();
    await scrollUpKeeps(async () => (await firstWholeRow(page)).index);
    await walk();
    await scrollUpKeeps(() => count - 1);
    expect(await focusedRow(page)).toBe(count - 1);
    // The first walk may change the height: a row that shows for the first time counts with its own height
    // from then on, and no longer with the likely one.
    const height = await page.evaluate(() => document.body.scrollHeight);
    await walk();
    await expect
      .poll(async () => Math.abs((await page.evaluate(() => document.body.scrollHeight)) - height))
      .toBeLessThanOrEqual(1);
    // Every row says its own place, and they come in order.
    const places = await page
      .locator("tr[data-index]")
      .evaluateAll((rows) =>
        rows.map((row) => [Number(row.dataset.index), Number(row.getAttribute("aria-rowindex"))]),
      );
    expect(places.every(([index = -1, place]) => place === index + 2)).toBe(true);
    expect(places).toEqual(places.toSorted(([a = 0], [b = 0]) => a - b));
  });

test("an open breakdown and its focus stay while a long list scrolls", async ({ page, stack }) => {
  await storeApps(stack, 200);
  await page.setViewportSize({ width: 1440, height: HEIGHT });
  await page.goto("/", { waitUntil: "networkidle" });
  const score = page
    .locator('tr[data-index="8"]')
    .getByRole("button", { name: /^Attention score/ });
  await score.click();
  const breakdown = page.getByRole("dialog", { name: "Attention score" });
  await expect(breakdown).toBeVisible();
  await expect(breakdown.getByRole("listitem").first()).toBeVisible();
  const hasFocus = () =>
    page.evaluate(() => document.activeElement?.closest("[role=dialog]") !== null);
  await expect.poll(hasFocus).toBe(true);

  await page.evaluate(() => window.scrollTo({ top: 4_000, behavior: "instant" }));
  await expect.poll(async () => (await firstWholeRow(page)).index).toBeGreaterThan(30);

  await expect(breakdown).toBeAttached();
  expect(await hasFocus()).toBe(true);
  await page.keyboard.press("Escape");
  await expect(breakdown).toBeHidden();
  await expect(score).toBeFocused();
});

/** Holds the answer for the part of long lists until the returned function is called. `then` runs with it. */
async function holdLongPart(page: Page, then = "") {
  const { promise, resolve } = Promise.withResolvers<undefined>();
  const seen = Promise.withResolvers<undefined>();
  await page.route("**/_next/static/chunks/*.js", async (route) => {
    const answer = await route.fetch();
    const code = await answer.text();
    const isPart = code.includes(LONG_LIST_CODE);
    if (isPart) {
      seen.resolve(undefined);
      await promise;
    }
    const body = isPart ? `${code}\n;${then}` : code;
    // The page may be gone by then.
    await route.fulfill({ response: answer, body }).catch(() => undefined);
  });
  return { isAsked: seen.promise, release: () => resolve(undefined) };
}

const rowsHeld = (page: Page) => page.getByRole("main").locator("tbody[data-rows]");

for (const count of [101, 200])
  test(`with ${count} apps, the late part takes no focus and closes no breakdown`, async ({
    page,
    stack,
  }) => {
    await storeApps(stack, count);
    await page.setViewportSize({ width: 1440, height: HEIGHT });
    for (const isOpen of [false, true]) {
      const { isAsked, release } = await holdLongPart(page);
      await page.goto("/", { waitUntil: "commit" });
      await isAsked;
      await expect(rowsHeld(page)).toHaveAttribute("data-rows", "start");
      const row = page.locator('tr[data-index="25"]');
      const score = row.getByRole("button", { name: /^Attention score/ });
      const breakdown = page.getByRole("dialog", { name: "Attention score" });
      if (isOpen) {
        await score.click();
        await expect(breakdown).toBeVisible();
      } else {
        await row.getByRole("rowheader").getByRole("link").focus();
        // WebKit scrolls to the focus some frames later.
        await expect(row.getByRole("rowheader").getByRole("link")).toBeInViewport();
      }
      const top = await topOf(page, 25);

      release();

      await expect(rowsHeld(page)).toHaveAttribute("data-rows", "window");
      expect(Math.abs((await topOf(page, 25)) - top)).toBeLessThanOrEqual(1);
      if (isOpen) {
        await expect(breakdown).toBeVisible();
        await page.keyboard.press("Escape");
        await expect(score).toBeFocused();
      } else await expect(row.getByRole("rowheader").getByRole("link")).toBeFocused();
      await page.unrouteAll({ behavior: "ignoreErrors" });
    }
  });

test("the page scrolls to a focus that comes right before the late part", async ({
  page,
  stack,
}) => {
  await storeApps(stack, 101);
  const focus = `document.currentScript.addEventListener("load", () =>
    document.querySelector('tr[data-index="25"] th a').focus())`;
  const { isAsked, release } = await holdLongPart(page, focus);
  await page.goto("/", { waitUntil: "commit" });
  await isAsked;
  await expect(rowsHeld(page)).toHaveAttribute("data-rows", "start");
  const link = page.locator('tr[data-index="25"]').getByRole("rowheader").getByRole("link");
  await expect(link).not.toBeInViewport();

  release();

  await expect(rowsHeld(page)).toHaveAttribute("data-rows", "window");
  await expect(link).toBeFocused();
  await expect(link).toBeInViewport();
});

test("all rows show if the part never answers", async ({ page, stack }) => {
  await storeApps(stack, 120);
  const { isAsked, release } = await holdLongPart(page);
  await page.goto("/", { waitUntil: "commit" });
  await isAsked;
  await expect(page.locator("tr[data-index]")).toHaveCount(36);

  await expect(page.locator("tr[data-index]")).toHaveCount(120);
  release();
});

for (const count of [60, 200])
  test(`with ${count} apps, the view does not jump when one moves or goes`, async ({
    page,
    stack,
  }) => {
    await storeApps(stack, count);
    await page.addInitScript(() => {
      const now = Date.now.bind(Date);
      Date.now = () => now() + Number(sessionStorage.getItem("later") ?? 0);
    });
    await page.setViewportSize({ width: 1440, height: HEIGHT });
    await page.goto("/", { waitUntil: "networkidle" });
    await expect(rowsHeld(page)).toHaveAttribute("data-rows", count > 100 ? "window" : "all");
    const nameOf = (index: number) =>
      page.locator(`tr[data-index="${index}"] th a`).first().innerText();
    const placeOf = (name: string) =>
      page.evaluate((text) => {
        const link = [...document.querySelectorAll("tr[data-index] th a")].find((each) =>
          each.textContent.startsWith(text),
        );
        return link?.closest("tr")?.getBoundingClientRect().top ?? -9_999;
      }, name);
    const comeBack = async () => {
      const answer = page.waitForResponse((response) => response.url().includes("/api/v1/apps"));
      await page.evaluate(() => {
        const later = Number(sessionStorage.getItem("later") ?? 0) + 120_000;
        sessionStorage.setItem("later", String(later));
        window.dispatchEvent(new Event("visibilitychange"));
        document.dispatchEvent(new Event("visibilitychange", { bubbles: true }));
      });
      await answer;
    };

    await page.evaluate(() => window.scrollTo({ top: 800, behavior: "instant" }));

    // The row at the upper edge of the view moves far down. The page must not go after it.
    const atEdge = await page.evaluate((bars) => {
      const rows = [...document.querySelectorAll<HTMLElement>("tr[data-index]")];
      const row = rows.find((each) => each.getBoundingClientRect().bottom > bars);
      return Number(row?.dataset.index);
    }, BARS);
    const moving = await nameOf(atEdge);
    await closePullRequest(stack, Number(/\d+$/.exec(moving)?.[0]));
    await comeBack();
    await expect.poll(() => nameOf(atEdge)).not.toBe(moving);
    expect(Math.abs((await page.evaluate(() => window.scrollY)) - 800)).toBeLessThanOrEqual(1);

    // The first one moves far down.
    const { index } = await firstWholeRow(page);
    expect(index).toBeGreaterThan(5);
    const flagged = await nameOf(0);
    const inSight = await nameOf(index);
    let before = await placeOf(inSight);
    await closePullRequest(stack, Number(/\d+$/.exec(flagged)?.[0]));
    await comeBack();
    await expect.poll(() => nameOf(0)).not.toBe(flagged);
    // At most the height of the row that has gone from above.
    expect(Math.abs((await placeOf(inSight)) - before)).toBeLessThanOrEqual(100);
    expect(Math.abs((await page.evaluate(() => window.scrollY)) - 800)).toBeLessThanOrEqual(100);

    // The new order is the start for what comes next: the first one goes.
    const gone = await nameOf(0);
    before = await placeOf(inSight);
    await removeApp(stack, Number(/\d+$/.exec(gone)?.[0]));
    await comeBack();
    await expect.poll(() => nameOf(0)).not.toBe(gone);
    expect(Math.abs((await placeOf(inSight)) - before)).toBeLessThanOrEqual(count > 100 ? 100 : 1);
  });
