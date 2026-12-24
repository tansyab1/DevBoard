import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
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

test("repeats a navigation that a change of the machine's network ended, and no other one", async ({
  page,
}) => {
  const failing = (...errors: string[]) => {
    let calls = 0;
    // The page that the fixture gives repeats already, so this replaces its method.
    page.goto = () => {
      const error = errors[calls];
      calls += 1;
      return error === undefined ? Promise.resolve(null) : Promise.reject(new Error(error));
    };
    return { steady: withSteadyNavigation(page), calls: () => calls };
  };
  const changed = "page.goto: net::ERR_NETWORK_CHANGED at http://127.0.0.1/";
  const once = failing(changed);
  await expect(once.steady.goto("/")).resolves.toBeNull();
  expect(once.calls()).toBe(2);

  const always = failing(changed, changed, changed, changed);
  await expect(always.steady.goto("/")).rejects.toThrow("ERR_NETWORK_CHANGED");
  expect(always.calls()).toBe(3);

  const refused = failing("page.goto: net::ERR_CONNECTION_REFUSED at http://127.0.0.1/");
  await expect(refused.steady.goto("/")).rejects.toThrow("ERR_CONNECTION_REFUSED");
  expect(refused.calls()).toBe(1);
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

  test("in CI, where files are uploaded, a screenshot but no trace, which would hold the cookies", async () => {
    const { results, files, output } = await runNested({ CI: "true" });
    expect(results.get("a wrong expectation")).toMatchObject({ status: "failed" });
    const left = filesIn(files);
    expect(left.filter((file) => /\.png$/.test(file))).not.toEqual([]);
    expect(left.filter((file) => /\.(zip|har|webm|trace|network)$/.test(file))).toEqual([]);
    expect(output).not.toContain("marker-cookie");
  });
});
