import type { BrowserContext, Page } from "@playwright/test";
import { expectNoAxeViolations } from "@/tests/a11y/support/axe";
import { withSteadyNavigation } from "./support/navigation";
import { expect, test } from "./support/test";
import { THEMES } from "./support/theme";
import { watchPolicy } from "./support/watch";

test.use({ app: "signed-in" });

const THEME_COOKIE = "__Host-devboard_theme";
const DENSITY_COOKIE = "__Host-devboard_density";
const SCRIPTS = /\/_next\/static\/.+\.js(?:\?|$)/;
const PAGES = ["/", "/sign-in"];

const root = (page: Page) => page.locator("html");
const isDark = (page: Page) =>
  page.evaluate(() => document.documentElement.classList.contains("dark"));

async function choose(page: Page, name: "Light" | "Dark" | "System") {
  await page.getByRole("button", { name: "Change theme" }).click();
  await page.getByRole("menuitemradio", { name }).click();
  await expect(page.getByRole("menu")).toHaveCount(0);
}

const store = (context: BrowserContext, name: string, value: string, url: string) =>
  context.addCookies([{ name, value, url, secure: true, sameSite: "Lax" }]);

/** Holds back all scripts of the next page until the returned function is called. */
async function holdScripts(page: Page): Promise<() => void> {
  let release = () => {};
  const released = new Promise<void>((done) => (release = done));
  await page.route(SCRIPTS, async (route) => {
    await released;
    await route.continue();
  });
  return () => release();
}

/** Notes the lightness of the page in every frame that has styles, from the first one on. */
async function watchFrames(page: Page) {
  await page.addInitScript(() => {
    const TRANSPARENT = "rgba(0, 0, 0, 0)";
    const seen: string[] = [];
    Object.assign(globalThis, { seenBackgrounds: seen });
    const look = () => {
      const body = document.querySelector("body");
      const colour = body ? getComputedStyle(body).backgroundColor : TRANSPARENT;
      if (colour !== TRANSPARENT && colour !== seen.at(-1)) seen.push(colour);
      requestAnimationFrame(look);
    };
    look();
  });
  return async () => {
    // The heading can be there before the first frame is noted.
    const seen = await page.waitForFunction(() => {
      const { seenBackgrounds } = globalThis as unknown as { seenBackgrounds: string[] };
      return seenBackgrounds.length > 0 && seenBackgrounds;
    });
    const colours = (await seen.jsonValue()) || [];
    // The build writes the tokens as `lab()`, whose lightness goes from 0 to 100.
    return colours.map((colour) => {
      const lightness = Number(/^lab\(([\d.]+)/.exec(colour)?.[1]);
      return lightness > 90 ? "light" : lightness < 10 ? "dark" : colour;
    });
  };
}

test("the top bar toggle changes the theme", async ({ page }) => {
  await page.emulateMedia({ colorScheme: "light" });
  await page.goto("/");
  await page.evaluate(() => Object.assign(globalThis, { isSamePage: true }));

  await choose(page, "Dark");
  expect(await isDark(page)).toBe(true);
  await choose(page, "Light");
  expect(await isDark(page)).toBe(false);

  expect(await page.evaluate(() => "isSamePage" in globalThis)).toBe(true);
});

test("the toggle works with the keyboard alone", async ({ page }) => {
  await page.emulateMedia({ colorScheme: "light", reducedMotion: "reduce" });
  await page.goto("/");
  const button = page.getByRole("button", { name: "Change theme" });

  await button.focus();
  // The tooltip shows that the page listens to the focus and the keys.
  await expect(page.getByRole("tooltip")).toHaveText("Change theme");
  await page.keyboard.press("Enter");
  await expect(page.getByRole("menuitemradio", { name: "Light" })).toBeFocused();
  await page.keyboard.press("ArrowDown");
  await expect(page.getByRole("menuitemradio", { name: "Dark" })).toBeFocused();
  await page.keyboard.press("Enter");

  await expect(root(page)).toHaveClass("dark");
  await expect(button).toBeFocused();
});

for (const theme of THEMES) {
  const other = theme === "dark" ? "light" : "dark";

  test(`no flash after a reload: ${theme} on a ${other} screen`, async ({ page }) => {
    await page.emulateMedia({ colorScheme: other });
    await page.goto("/");
    await choose(page, theme === "dark" ? "Dark" : "Light");
    const shades = await watchFrames(page);

    for (const address of PAGES) {
      const releaseScripts = await holdScripts(page);
      await page.goto(address, { waitUntil: "commit" });
      await expect(page.getByRole("heading", { level: 1 })).toBeVisible();
      expect(await shades()).toEqual([theme]);
      releaseScripts();
      await page.waitForLoadState("load");
      await expect(root(page)).toHaveAttribute("data-theme", theme);
      expect(await shades()).toEqual([theme]);
    }
  });

  test(`no flash after a reload: System on a ${theme} screen`, async ({ page }) => {
    await page.emulateMedia({ colorScheme: theme });
    const shades = await watchFrames(page);

    for (const address of PAGES) {
      const releaseScripts = await holdScripts(page);
      await page.goto(address, { waitUntil: "commit" });
      await expect(page.getByRole("heading", { level: 1 })).toBeVisible();
      expect(await shades()).toEqual([theme]);
      releaseScripts();
      await page.waitForLoadState("load");
      expect(await shades()).toEqual([theme]);
    }
  });
}

test("system follows the operating system", async ({ page }) => {
  await page.emulateMedia({ colorScheme: "light" });
  await page.goto("/");
  await choose(page, "Dark");
  await choose(page, "System");
  expect(await isDark(page)).toBe(false);

  await page.emulateMedia({ colorScheme: "dark" });
  await expect(root(page)).toHaveClass("dark");
  await page.emulateMedia({ colorScheme: "light" });
  await expect(root(page)).not.toHaveClass("dark");
});

test("an invalid cookie means system", async ({ page, context, stack }) => {
  await store(context, THEME_COOKIE, "blue", stack.appUrl);
  await page.emulateMedia({ colorScheme: "dark" });

  await page.goto("/");

  await expect(root(page)).toHaveAttribute("data-theme", "system");
  expect(await isDark(page)).toBe(true);
});

test("a second tab takes over the choice", async ({ page, context }) => {
  await page.emulateMedia({ colorScheme: "light" });
  await page.goto("/");
  const second = withSteadyNavigation(await context.newPage());
  await second.emulateMedia({ colorScheme: "light" });
  await second.goto("/sign-in", { waitUntil: "networkidle" });

  await choose(page, "Dark");

  await expect(root(second)).toHaveClass("dark");
  await second.reload();
  expect(await isDark(second)).toBe(true);
});

// The control itself is tested beside its component. T-104 puts it on a page.
test("density survives a reload", async ({ page, context, stack }) => {
  await page.goto("/");
  await expect(root(page)).toHaveAttribute("data-density", "compact");

  await store(context, DENSITY_COOKIE, "comfortable", stack.appUrl);
  await page.reload();

  await expect(root(page)).toHaveAttribute("data-density", "comfortable");
});

test("a browser that refuses cookies still changes the theme of the page", async ({ page }) => {
  const errors: string[] = [];
  page.on("pageerror", (error) => errors.push(error.message));
  await page.addInitScript(() => {
    const refuse = () => {
      throw new DOMException("The operation is insecure.", "SecurityError");
    };
    Object.defineProperty(Document.prototype, "cookie", { get: refuse, set: refuse });
  });
  await page.emulateMedia({ colorScheme: "light" });
  await page.goto("/");

  await choose(page, "Dark");

  expect(await isDark(page)).toBe(true);
  expect(errors).toEqual([]);
});

test.describe("without JavaScript", () => {
  test.use({ javaScriptEnabled: false });

  test("a page has the chosen theme, and System is light", async ({ page, context, stack }) => {
    await page.emulateMedia({ colorScheme: "dark" });
    await page.goto("/sign-in");
    await expect(page.getByRole("heading", { level: 1 })).toBeVisible();
    await expect(root(page)).not.toHaveClass("dark");

    await store(context, THEME_COOKIE, "dark", stack.appUrl);
    await page.reload();
    await expect(root(page)).toHaveClass("dark");
  });
});

test.describe("under a policy with a nonce", () => {
  const NONCE = "dGhlbWUtdGVzdC1ub25jZQ==";
  const POLICY = `script-src 'self' 'nonce-${NONCE}' 'strict-dynamic'; object-src 'none'; base-uri 'none'`;

  /**
   * What `proxy.ts` (T-011) will do: the policy in the request, where Next.js reads the nonce for its own
   * scripts, and in the answer; and the nonce for the theme script in `x-nonce`.
   */
  const actAsProxy = (page: Page, headers: Readonly<Record<string, string>>) =>
    page.route(
      (url) => url.pathname === "/" || url.pathname === "/sign-in",
      async (route) => {
        const sent = { ...route.request().headers(), "content-security-policy": POLICY };
        const response = await route.fetch({ headers: { ...sent, ...headers }, maxRedirects: 0 });
        const answer = { ...response.headers(), "content-security-policy": POLICY };
        await route.fulfill({ response, headers: answer });
      },
    );

  test("the inline theme script carries the nonce and runs", async ({ page }) => {
    await page.emulateMedia({ colorScheme: "dark" });
    await actAsProxy(page, { "x-nonce": NONCE });

    for (const address of PAGES) {
      const releaseScripts = await holdScripts(page);
      await page.goto(address, { waitUntil: "commit" });
      await expect(page.getByRole("heading", { level: 1 })).toBeVisible();
      expect(await isDark(page)).toBe(true);
      const nonce = page.locator("head script:not([src])").first();
      expect(await nonce.evaluate((script: HTMLScriptElement) => script.nonce)).toBe(NONCE);
      releaseScripts();
      await page.waitForLoadState("load");
    }
    // The fixture fails this test for any violation of the policy.
  });

  test("without the nonce it is blocked, and the page corrects itself", async ({ browser }) => {
    // Not the context of the fixture, because this violation is wanted.
    const context = await browser.newContext({ colorScheme: "dark" });
    const policy = await watchPolicy(context);
    const page = withSteadyNavigation(await context.newPage());
    await actAsProxy(page, {});
    const releaseScripts = await holdScripts(page);

    await page.goto("/sign-in", { waitUntil: "commit" });
    await expect(page.getByRole("heading", { level: 1 })).toBeVisible();
    expect(await isDark(page)).toBe(false);
    await expect(policy.check()).rejects.toThrow(/script-src/);

    releaseScripts();
    await expect(root(page)).toHaveClass("dark");
    await context.close();
  });
});

for (const theme of THEMES) {
  test(`the open menu has no axe violation: ${theme}`, async ({ page }) => {
    await page.emulateMedia({ colorScheme: theme });
    await page.goto("/");
    await expectNoAxeViolations(page);

    await page.getByRole("button", { name: "Change theme" }).click();
    await expect(page.getByRole("menu")).toBeVisible();

    await expectNoAxeViolations(page);
  });
}

test("the menu can be used in forced colours", async ({ page }) => {
  await page.emulateMedia({ forcedColors: "active", colorScheme: "light" });
  await page.goto("/");

  await choose(page, "Dark");

  await expect(root(page)).toHaveClass("dark");
  await expect(page.getByRole("button", { name: "Change theme" })).toBeVisible();
});
