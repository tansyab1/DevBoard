import { createSocket } from "node:dgram";
import { once } from "node:events";
import { readdirSync, readFileSync } from "node:fs";
import { createServer } from "node:http";
import { connect, type AddressInfo } from "node:net";
import { networkInterfaces } from "node:os";
import { join } from "node:path";
import { setTimeout as sleep } from "node:timers/promises";
import { chromium, type Page } from "@playwright/test";
import { expect, test } from "./test";
import { BROWSERS_START_MS, startBrowsers } from "./browsers";
import { runNested } from "./nested/run";
import { withSteadyNavigation } from "./navigation";
import { withSeededPage } from "./seeded-page";
import { askForBrowsers } from "./services";
import { setTheme, waitUntilStill } from "./theme";
import { expectNoOverflow, WIDTHS } from "./widths";
import { startOutsideProxy, watchPolicy } from "./watch";

/** Asks from a page for an address, and says whether an answer came. */
const askFrom = (page: Page, address: string) =>
  page.evaluate(
    (to) =>
      fetch(to, { mode: "no-cors" }).then(
        () => "answer",
        () => "refused",
      ),
    address,
  );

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

test("a request to an outside host is refused and named, without its path", async ({
  browser,
  outside,
}) => {
  const context = await browser.newContext();
  const page = await context.newPage();
  try {
    await withSeededPage({ body: "<h1>Seeded</h1>" }, async (url) => {
      await page.goto(url);
      expect(() => outside.check()).not.toThrow();
      expect(await askFrom(page, "https://outside.test/path?token=marker")).toBe("refused");
    });
    expect(() => outside.check()).toThrow(/outside\.test:443$/m);
    expect(() => outside.check()).not.toThrow();
  } finally {
    await context.close();
  }
});

test("only the names of this machine are let through, and not a name that holds one", async ({
  browser,
  browsersFrom,
  outside,
}) => {
  const context = await browser.newContext();
  const page = await context.newPage();
  await withSeededPage({ body: "<h1>Seeded</h1>" }, async (url) => {
    const { port } = new URL(url);
    await page.goto(url);
    const ask = (address: string) =>
      page.evaluate(
        (to) =>
          to.startsWith("ws")
            ? new Promise<string>((resolve) => {
                const socket = new WebSocket(to);
                socket.onopen = () => resolve("answer");
                socket.onerror = () => resolve("refused");
              })
            : fetch(to, { mode: "no-cors" }).then(
                () => "answer",
                () => "refused",
              ),
        address,
      );
    for (const host of ["localhost", "127.0.0.1"]) {
      expect(await ask(`http://${host}:${port}/`), host).toBe("answer");
      expect(() => outside.check()).not.toThrow();
    }
    // Chromium on this machine does not ask a proxy for these. They lead back to this machine.
    const loopback = [`http://127.0.0.2:${port}`, `http://outside.test.localhost:${port}`];
    for (const address of [
      ...(browsersFrom === "container" ? loopback : []),
      `http://localhost.outside.test:${port}`,
      `http://127.0.0.1.outside.test:${port}`,
      `https://localhost.outside.test:${port}`,
      `https://127.0.0.1.outside.test:${port}`,
      `ws://localhost.outside.test:${port}`,
      `ws://outside.test:${port}`,
    ]) {
      expect(await ask(address), address).toBe("refused");
      expect(() => outside.check(), address).toThrow(`refused:\n  ${new URL(address).host}`);
      expect(() => outside.check(), address).not.toThrow();
    }
  });
  await context.close();
});

const AUTOFILL = "content-autofill.googleapis.com";

test("the host that Chromium asks by itself is refused, but it alone is not reported", async ({
  browser,
  outside,
}) => {
  const context = await browser.newContext();
  const page = await context.newPage();
  await withSeededPage({ body: "<h1>Seeded</h1>" }, async (url) => {
    await page.goto(url);
    expect(await askFrom(page, `https://${AUTOFILL}/v1/pages/marker`)).toBe("refused");
    expect(() => outside.check()).not.toThrow();
    for (const host of [
      "fonts.googleapis.com:443",
      "googleapis.com:443",
      `other.${AUTOFILL}:443`,
      `${AUTOFILL}.outside.test:443`,
      `${AUTOFILL}:8443`,
    ]) {
      expect(await askFrom(page, `https://${host}/`), host).toBe("refused");
      expect(() => outside.check(), host).toThrow(`refused:\n  ${host}`);
    }
    expect(await askFrom(page, `http://${AUTOFILL}/`)).toBe("refused");
    expect(() => outside.check()).toThrow(`refused:\n  ${AUTOFILL}:80`);
  });
  await context.close();
});

test("a page that asks for that host is reported, in whatever way it asks", async ({
  page,
  outside,
}) => {
  const address = `https://${AUTOFILL}/a`;
  const isReported = () => expect(() => outside.check()).toThrow(`refused:\n  ${AUTOFILL}:443`);
  await withSeededPage({ body: "<h1>Seeded</h1>" }, async (url) => {
    await page.goto(url);
    expect(await askFrom(page, address)).toBe("refused");
    isReported();
    // The policy of DevBoard lets a script add another one from any host ('strict-dynamic').
    for (const [tag, attributes] of [
      ["script", { src: address }],
      ["img", { src: address }],
      ["link", { rel: "stylesheet", href: address }],
    ] as const) {
      await page.evaluate(
        ([name, all]) =>
          new Promise((resolve) => {
            const element = Object.assign(document.createElement(name), all);
            element.addEventListener("error", resolve);
            document.head.append(element);
          }),
        [tag, attributes] as const,
      );
      isReported();
    }
  });
});

test("a context without the settings of a test, as for the shared sign-in, has the same proxy", async ({
  browser,
  outside,
}) => {
  // Playwright adds the settings only where the name is missing.
  const context = await browser.newContext({ proxy: undefined });
  const page = await context.newPage();
  await withSeededPage({ body: "<h1>Seeded</h1>" }, async (url) => {
    await page.goto(url);
    await expect(page.locator("h1")).toBeVisible();
    await page.evaluate(() => fetch("https://outside.test/", { mode: "no-cors" }).catch(() => {}));
    expect(() => outside.check()).toThrow(/outside\.test:443$/m);
  });
  await context.close();
});

test("traffic that asks no proxy cannot leave the container", async ({ page, browsersFrom }) => {
  test.skip(browsersFrom !== "container", "A browser on this machine has its network.");
  const packets: string[] = [];
  const addresses = Object.values(networkInterfaces()).flatMap((all = []) =>
    all.filter(({ family, internal }) => family === "IPv4" && !internal).map((one) => one.address),
  );
  expect(addresses).not.toEqual([]);
  const server = createSocket("udp4", (_data, { address }) => packets.push(address));
  server.bind(0);
  await once(server, "listening");
  const { port } = server.address();
  await withSeededPage({ body: "<h1>Seeded</h1>" }, async (url) => {
    await page.goto(url);
    // WebRTC finds its way with UDP packets. It ends with "complete" when it has given up.
    await page.evaluate(
      async (urls) => {
        const connection = new RTCPeerConnection({ iceServers: [{ urls }] });
        connection.createDataChannel("data");
        const isOver = new Promise<void>((resolve) => {
          connection.onicegatheringstatechange = () => {
            if (connection.iceGatheringState === "complete") resolve();
          };
        });
        await connection.setLocalDescription(await connection.createOffer());
        await Promise.race([isOver, new Promise((resolve) => setTimeout(resolve, 3_000))]);
        connection.close();
      },
      addresses.map((address) => `stun:${address}:${port}`),
    );
  });
  server.close();
  expect(packets).toEqual([]);
});

test("the proxy ends with a connection that is still open", async () => {
  const outside = await startOutsideProxy();
  await withSeededPage({ body: "<h1>Seeded</h1>" }, async (url) => {
    const browser = connect(Number(new URL(outside.settings.server).port), "127.0.0.1");
    browser.write(`CONNECT ${new URL(url).host} HTTP/1.1\r\n\r\n`);
    const [answer] = (await once(browser, "data")) as [Buffer];
    expect(answer.toString()).toMatch(/^HTTP\/1\.1 200 /);
    const ended = once(browser, "close");
    await outside.close();
    await ended;
  });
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

  type Fault = "cut" | "missing";
  const FILES = {
    "/page.css": { type: "text/css", text: "h1 { color: rgb(1, 2, 3) }" },
    "/page.js": { type: "text/javascript", text: "document.title = 'Ran'" },
  };
  const isFile = (path: string): path is keyof typeof FILES => path in FILES;

  /**
   * A page with a CSS file and a script. `faults` names, for the first load, the second one and so on, what
   * happens to its files and to the page itself. As above, the connections are really cut and only the name
   * of the reason is replaced.
   */
  async function withFaultyFiles(
    {
      page,
      faults,
      name = CHANGED,
      head = "",
      policy,
    }: {
      page: Page;
      faults: Record<string, Fault>[];
      name?: string;
      head?: string;
      policy?: string;
    },
    visit: (url: string, loads: () => number) => Promise<void>,
  ) {
    let loads = 0;
    const server = createServer((request, response) => {
      const path = request.url ?? "";
      if (path === "/") loads += 1;
      // By load and not by request, because Chromium asks again when an open connection is cut.
      const fault = faults[loads - 1]?.[path];
      if (fault === "cut") return void request.socket.destroy();
      const file = isFile(path) ? FILES[path] : undefined;
      if (fault === "missing" || (file === undefined && path !== "/")) {
        return void response.writeHead(404).end();
      }
      const html = `${head}<link rel="stylesheet" href="/page.css"><h1>Seeded</h1><script src="/page.js"></script>`;
      response.writeHead(200, {
        "Content-Type": file?.type ?? "text/html",
        ...(policy && { "Content-Security-Policy": policy }),
      });
      response.end(file?.text ?? html);
    }).listen(0, "127.0.0.1");
    await once(server, "listening");
    const rename = (text: string) => text.replace("net::ERR_EMPTY_RESPONSE", name);
    const renameError = (error: unknown) => {
      throw new Error(rename(String(error)));
    };
    const original = Object.getPrototypeOf(page) as Page;
    page.goto = (...input) => original.goto.apply(page, input).catch(renameError);
    page.reload = (...input) => original.reload.apply(page, input).catch(renameError);
    page.on("requestfailed", (request) => {
      const errorText = rename(request.failure()?.errorText ?? "");
      request.failure = () => ({ errorText });
    });
    try {
      await visit(`http://127.0.0.1:${(server.address() as AddressInfo).port}/`, () => loads);
    } finally {
      server.close();
      server.closeAllConnections();
    }
  }

  const expectWholePage = async (page: Page) => {
    await expect(page.locator("h1")).toHaveCSS("color", "rgb(1, 2, 3)");
    await expect(page).toHaveTitle("Ran");
  };

  test("a page whose CSS or script ends with net::ERR_NETWORK_CHANGED is loaded again when the network is quiet", async ({
    page,
  }) => {
    const faults: Record<string, Fault>[] = [{ "/page.css": "cut" }, { "/page.js": "cut" }];
    let looks = 0;
    const addresses = () => String(Math.min((looks += 1), 10));
    await withFaultyFiles({ page, faults }, async (url, loads) => {
      // With a hash, a second `goto` would stay in the same document.
      const answer = await withSteadyNavigation(page, { ...QUIET, addresses }).goto(`${url}#part`);
      expect(answer?.status()).toBe(200);
      expect(loads()).toBe(3);
      expect(looks).toBeGreaterThan(10);
      expect(page.url()).toBe(`${url}#part`);
      await expectWholePage(page);
    });
  });

  test("the network may also change while the page is loaded again", async ({ page }) => {
    const faults: Record<string, Fault>[] = [{ "/page.css": "cut" }, { "/": "cut" }];
    await withFaultyFiles({ page, faults }, async (url, loads) => {
      await withSteadyNavigation(page, QUIET).goto(url);
      expect(loads()).toBe(3);
      await expectWholePage(page);
    });
  });

  test("a CSS file or script that fails for another reason still fails the test", async ({
    page,
  }) => {
    const missing = { "/page.css": "missing", "/page.js": "missing" } as const;
    const cut = { "/page.css": "cut", "/page.js": "cut" } as const;
    for (const [fault, name] of [
      [missing, CHANGED],
      [cut, "net::ERR_EMPTY_RESPONSE"],
      [cut, "net::ERR_CONNECTION_REFUSED"],
      [cut, "net::ERR_NETWORK_CHANGED_OTHER"],
    ] as const) {
      // Only the first load is faulty, so a second one would hide it.
      await withFaultyFiles({ page, faults: [fault], name }, async (url, loads) => {
        await withSteadyNavigation(page, QUIET).goto(url);
        expect(loads()).toBe(1);
        await expect(page.locator("h1")).not.toHaveCSS("color", "rgb(1, 2, 3)");
        await expect(page).not.toHaveTitle("Ran");
      });
      page.removeAllListeners("requestfailed");
    }
  });

  test("a file that is missing is not hidden by another one that the network took", async ({
    page,
  }) => {
    const faults: Record<string, Fault>[] = [{ "/page.css": "cut", "/page.js": "missing" }];
    await withFaultyFiles({ page, faults }, async (url, loads) => {
      await expect(withSteadyNavigation(page, QUIET).goto(url)).rejects.toThrow(
        /page\.css: net::ERR_NETWORK_CHANGED.*page\.js: 404/s,
      );
      expect(loads()).toBe(1);
    });
  });

  test.describe("without JavaScript", () => {
    test.use({ javaScriptEnabled: false });
    // As in the pages of the product. Chromium refuses it with the reason that it also gives for a policy.
    const PRELOAD = '<link rel="preload" href="/page.js" as="script">';

    test("a page is loaded again, although Chromium refuses its scripts", async ({ page }) => {
      const faults: Record<string, Fault>[] = [{ "/page.css": "cut" }];
      const refused: string[] = [];
      page.on("requestfailed", (request) => {
        if (request.resourceType() === "script") refused.push(request.failure()?.errorText ?? "");
      });
      await withFaultyFiles({ page, faults, head: PRELOAD }, async (url, loads) => {
        await withSteadyNavigation(page, QUIET).goto(url);
        expect(loads()).toBe(2);
        expect(refused).toEqual(["csp", "csp"]);
        await expect(page.locator("h1")).toHaveCSS("color", "rgb(1, 2, 3)");
      });
    });

    test("a file that is missing still fails the test", async ({ page }) => {
      const faults: Record<string, Fault>[] = [{ "/page.css": "cut" }];
      const head = `${PRELOAD}<link rel="stylesheet" href="/other.css">`;
      await withFaultyFiles({ page, faults, head }, async (url, loads) => {
        const error = await withSteadyNavigation(page, QUIET)
          .goto(url)
          .catch((reason: unknown) => String(reason));
        expect(error).toMatch(/page\.css: net::ERR_NETWORK_CHANGED.*other\.css: 404/s);
        expect(error).not.toContain("page.js");
        expect(loads()).toBe(1);
      });
    });
  });

  test("a file that the policy refuses is not hidden by another one that the network took", async ({
    browser,
  }) => {
    const other = '<link rel="stylesheet" href="http://127.0.0.2/other.css">';
    for (const [javaScriptEnabled, policy, head, refused] of [
      [true, "script-src 'none'", "", "page.js"],
      [true, "style-src 'self'", other, "other.css"],
      [false, "style-src 'self'", other, "other.css"],
    ] as const) {
      // Its own context, because the one of the fixture fails the test for each violation.
      const context = await browser.newContext({ javaScriptEnabled });
      const page = await context.newPage();
      const faults: Record<string, Fault>[] = [{ "/page.css": "cut" }];
      await withFaultyFiles({ page, faults, head, policy }, async (url, loads) => {
        const error = await withSteadyNavigation(page, QUIET)
          .goto(url)
          .catch((reason: unknown) => String(reason));
        expect(error).toMatch(/page\.css: net::ERR_NETWORK_CHANGED/);
        expect(error).toContain(`${refused}: csp`);
        expect(loads()).toBe(1);
      });
      await context.close();
    }
  });

  test("a page that loses a file at every load is loaded a limited number of times", async ({
    page,
  }) => {
    const faults = Array<Record<string, Fault>>(50).fill({ "/page.js": "cut" });
    await withFaultyFiles({ page, faults }, async (url, loads) => {
      await expect(withSteadyNavigation(page, QUIET).goto(url)).rejects.toThrow(
        /page\.js: net::ERR_NETWORK_CHANGED/,
      );
      expect(loads()).toBe(6);
    });
  });
});

test("after a change of the theme no colour is still changing", async ({ page }) => {
  const head = `<style>
    @keyframes turn { to { rotate: 360deg } }
    h1 { color: rgb(0, 0, 0); transition: color 400ms linear }
    .dark h1 { color: rgb(200, 200, 200) }
    p { animation: turn 1s linear infinite }
  </style>`;
  await withSeededPage({ head, body: "<h1>Seeded</h1><p>Never ends</p>" }, async (url) => {
    await page.goto(url);
    const colour = () => page.locator("h1").evaluate((title) => getComputedStyle(title).color);
    await setTheme(page, "dark");
    expect(await colour()).toBe("rgb(200, 200, 200)");
    await setTheme(page, "light");
    expect(await colour()).toBe("rgb(0, 0, 0)");
  });
});

test("a change that takes too long is named", async ({ page }) => {
  const head = "<style>@keyframes fade { to { opacity: 0 } } h1 { animation: fade 60s }</style>";
  await withSeededPage({ head, body: "<h1>Seeded</h1>" }, async (url) => {
    await page.goto(url);
    await expect(waitUntilStill(page, 200)).rejects.toThrow("after 0.2 s: fade of <h1>");
  });
});

test("no process shows the secret path of the browsers in its arguments", async ({
  browserName,
  browsersFrom,
}) => {
  test.skip(browsersFrom !== "container" || browserName !== "chromium", "There is one container.");
  test.skip(process.platform !== "linux", "Only Linux has /proc.");
  const secretPath = new URL((await askForBrowsers()).endpoint).pathname.slice(1);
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

test("a container whose browsers do not start is not waited for, and its output is the reason", async ({
  browserName,
  browsersFrom,
}) => {
  test.skip(browsersFrom !== "container" || browserName !== "chromium", "There is one container.");
  test.setTimeout(BROWSERS_START_MS);
  await expect(startBrowsers('throw new Error("The planted server fails.");')).rejects.toThrow(
    /did not start:[^]*The planted server fails\./,
  );
});

test("the container ends when it is told to, also with a browser that is still open", async ({
  browserName,
  browsersFrom,
}) => {
  test.skip(browsersFrom !== "container" || browserName !== "chromium", "There is one container.");
  test.setTimeout(BROWSERS_START_MS);
  const { endpoint, stop } = await startBrowsers();
  await chromium.connect(endpoint).then((browser) => browser.newPage());
  const ended = stop().then(() => "ended");
  expect(await Promise.race([ended, sleep(30_000, "still runs")])).toBe("ended");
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
