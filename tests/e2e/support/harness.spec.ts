import { once } from "node:events";
import { readdirSync, readFileSync } from "node:fs";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { join } from "node:path";
import type { Page } from "@playwright/test";
import { expect, test } from "./test";
import { runNested } from "./nested/run";
import { withSteadyNavigation } from "./navigation";
import { withSeededPage } from "./seeded-page";
import { askForBrowsers } from "./services";
import { expectNoOverflow, WIDTHS } from "./widths";
import { startOutsideProxy, watchPolicy } from "./watch";

test("a violation of the policy is seen in every engine, without the query of an address", async ({
  browser,
}) => {
  const context = await browser.newContext();
  const policy = await watchPolicy(context);
  const page = await context.newPage();
  const headers = { "Content-Security-Policy": "default-src 'none'; img-src 'self'" };
  await withSeededPage({ body: "<h1>Seeded</h1>", headers }, async (url) => {
    await page.goto(url);
    await expect(policy.check()).resolves.toBeUndefined();
  });
  const body = '<img src="http://127.0.0.2/a.png?state=marker" alt="">';
  await withSeededPage({ body, headers }, async (url) => {
    await page.goto(url);
    const error = await policy.check().catch((reason: unknown) => String(reason));
    expect(error).toMatch(/img-src/);
    expect(error).not.toContain("marker");
  });
  await context.close();
});

test("a request to an outside host is refused and named, without its path", async ({ browser }) => {
  const outside = await startOutsideProxy();
  const context = await browser.newContext({ proxy: outside.settings });
  const page = await context.newPage();
  try {
    await withSeededPage({ body: "<h1>Seeded</h1>" }, async (url) => {
      await page.goto(url);
      expect(() => outside.check()).not.toThrow();
      const get = (address: string) =>
        page.evaluate(
          (to) =>
            fetch(to, { mode: "no-cors" }).then(
              () => "answer",
              () => "refused",
            ),
          address,
        );
      expect(await get("https://outside.test/path?token=marker")).toBe("refused");
    });
    expect(() => outside.check()).toThrow(/outside\.test:443$/m);
    expect(() => outside.check()).not.toThrow();
  } finally {
    await context.close();
    await outside.close();
  }
});

test.describe("a change of the machine's network", () => {
  test.skip(({ browserName }) => browserName !== "chromium", "Only Chromium ends its connections.");

  const CHANGED = "net::ERR_NETWORK_CHANGED";
  const QUIET = { addresses: () => "", quietMs: 50, limitMs: 10_000 };

  /**
   * A page whose first navigations are really cut, so Chromium loads its own error page for each one. No
   * tool can make it name the network as the reason without changing the network of this machine, so only
   * the name in the message is replaced.
   */
  async function withCutNavigations(
    { page, cuts, name = CHANGED }: { page: Page; cuts: number; name?: string },
    visit: (url: string, requests: () => number) => Promise<void>,
  ) {
    let requests = 0;
    const server = createServer((request, response) => {
      requests += 1;
      if (requests <= cuts) return void request.socket.destroy();
      response.writeHead(200, { "Content-Type": "text/html" }).end("<h1>Seeded</h1>");
    }).listen(0, "127.0.0.1");
    await once(server, "listening");
    // The page that the fixture gives repeats already, so this starts from the method of its class.
    const goto = (Object.getPrototypeOf(page) as Page).goto.bind(page);
    page.goto = (...input) =>
      goto(...input).catch((error: unknown) => {
        throw new Error(String(error).replace("net::ERR_EMPTY_RESPONSE", name));
      });
    try {
      await visit(`http://127.0.0.1:${(server.address() as AddressInfo).port}/`, () => requests);
    } finally {
      server.close();
      server.closeAllConnections();
    }
  }

  test("a navigation is repeated after Chromium has loaded its error page", async ({ page }) => {
    await withCutNavigations({ page, cuts: 5 }, async (url, requests) => {
      const answer = await withSteadyNavigation(page, QUIET).goto(url);
      expect(answer?.status()).toBe(200);
      expect(requests()).toBe(6);
      expect(page.url()).toBe(url);
    });
  });

  test("the repeat waits until the network is quiet", async ({ page }) => {
    let looks = 0;
    // Another address at each of the first ten looks, then always the same.
    const addresses = () => String(Math.min((looks += 1), 10));
    await withCutNavigations({ page, cuts: 1 }, async (url, requests) => {
      await withSteadyNavigation(page, { ...QUIET, addresses }).goto(url);
      expect(requests()).toBe(2);
      expect(looks).toBeGreaterThan(10);
    });
  });

  test("a network that does not become quiet fails with a clear message", async ({ page }) => {
    let looks = 0;
    const restless = { ...QUIET, addresses: () => String((looks += 1)), limitMs: 500 };
    await withCutNavigations({ page, cuts: 1 }, async (url, requests) => {
      const error = await withSteadyNavigation(page, restless)
        .goto(url)
        .catch((reason: unknown) => reason as Error);
      expect(error).toMatchObject({
        message: expect.stringMatching(/network of this machine.*0\.5 s/),
        cause: { message: expect.stringContaining(CHANGED) },
      });
      expect(requests()).toBe(1);
    });
  });

  test("a connection that is cut again and again also ends at the limit", async ({ page }) => {
    await withCutNavigations({ page, cuts: Infinity }, async (url) => {
      const steady = withSteadyNavigation(page, { ...QUIET, limitMs: 500 });
      await expect(steady.goto(url)).rejects.toThrow(/network of this machine/);
    });
  });

  test("no other error of a navigation is repeated", async ({ page }) => {
    for (const name of [
      "net::ERR_EMPTY_RESPONSE",
      "net::ERR_CONNECTION_REFUSED",
      'interrupted by another navigation to "chrome-error://chromewebdata/"',
    ]) {
      await withCutNavigations({ page, cuts: 1, name }, async (url, requests) => {
        await expect(withSteadyNavigation(page, QUIET).goto(url)).rejects.toThrow(name);
        expect(requests()).toBe(1);
        await page.waitForURL("chrome-error://chromewebdata/");
      });
    }
  });
});

test("no process shows the secret path of the browsers in its arguments", async ({
  browserName,
  browsersFrom,
}) => {
  test.skip(browsersFrom !== "container" || browserName !== "chromium", "There is one container.");
  test.skip(process.platform !== "linux", "Only Linux has /proc.");
  const secretPath = new URL(await askForBrowsers()).pathname.slice(1);
  expect(secretPath).toMatch(/^[\da-f]{32}$/);
  const commands = readdirSync("/proc")
    .filter((name) => /^\d+$/.test(name))
    .flatMap((id) => {
      try {
        return [readFileSync(`/proc/${id}/cmdline`, "utf8")];
      } catch {
        return []; // It has ended.
      }
    });
  // The container shares the kernel, so its processes are in the list.
  expect(commands.some((command) => command.includes("run-server"))).toBe(true);
  expect(commands.filter((command) => command.includes(secretPath))).toHaveLength(0);
});

test("finds a page that is wider than the window", async ({ page }) => {
  expect(WIDTHS).toEqual([320, 375, 768, 1024, 1440, 1920]);
  const box = (width: string) => ({ body: `<div style="height:9px;width:${width}"></div>` });
  await withSeededPage(box("100%"), async (url) => {
    await page.goto(url);
    await expectNoOverflow(page);
  });
  await withSeededPage(box("500px"), async (url) => {
    await page.goto(url);
    await expect(expectNoOverflow(page)).rejects.toThrow(/320 px.*375 px/s);
  });
});

test.describe("what a failure leaves", () => {
  test.skip(({ browserName }) => browserName !== "chromium", "The nested run uses Chromium only.");
  test.setTimeout(180_000);

  const filesIn = (folder: string) =>
    readdirSync(folder, { recursive: true, encoding: "utf8" }).map((file) => join(folder, file));

  test("a trace and a screenshot on this machine, and nothing for a test that passes", async () => {
    const { results, files } = await runNested();
    expect(results.get("a request to an outside host")?.error).toMatch(/outside\.test:80/);
    const left = filesIn(files);
    expect(left.filter((file) => file.includes("wrong-expectation"))).toEqual(
      expect.arrayContaining([
        expect.stringMatching(/trace\.zip$/),
        expect.stringMatching(/\.png$/),
      ]),
    );
    expect(left.filter((file) => file.includes("keeps-its-policy"))).toEqual([]);
  });

  // GitHub sets GITHUB_ACTIONS itself, and no workflow can change it.
  const inCi: Record<string, string>[] = [{ CI: "true" }, { CI: "", GITHUB_ACTIONS: "true" }];
  for (const variables of inCi) {
    test(`in CI, where files are uploaded, a screenshot but no trace, which would hold the cookies: ${JSON.stringify(variables)}`, async () => {
      const { results, files, output } = await runNested(variables);
      expect(results.get("a wrong expectation")).toMatchObject({ status: "failed" });
      const left = filesIn(files);
      expect(left.filter((file) => /\.png$/.test(file))).not.toEqual([]);
      expect(left.filter((file) => /\.(zip|har|webm|trace|network)$/.test(file))).toEqual([]);
      expect(output).not.toContain("marker-cookie");
    });
  }
});
