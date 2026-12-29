import { networkInterfaces } from "node:os";
import { setTimeout as sleep } from "node:timers/promises";
import type { Frame, Page, Request, Response } from "@playwright/test";

/**
 * Chromium ends its HTTP/2 connections with this error when any address of this machine changes, and
 * starting or removing a container of another run or project does that, several times within seconds.
 */
const NETWORK_CHANGED = "net::ERR_NETWORK_CHANGED";
/** Chromium's reason for a file that the policy refuses, and for a script while JavaScript is off. */
const REFUSED = "csp";
/** What Chromium loads after a navigation that failed. */
const ERROR_PAGE = "chrome-error://chromewebdata/";
const ERROR_PAGE_MS = 15_000;
const POLL_MS = 50;
/** What a page needs to look and work as built, by the names of Playwright. */
const FILE_TYPES = ["stylesheet", "script", "font"];
const MOST_RELOADS = 5;

export interface Patience {
  /** The addresses of this machine, which are also those of a browser on it. */
  readonly addresses: () => string;
  /** How long they must stay the same before a navigation is repeated. */
  readonly quietMs: number;
  /** For a navigation with all its repeats. Below the time limit of a test, so its message is seen. */
  readonly limitMs: number;
}
const PATIENCE: Patience = {
  addresses: () => JSON.stringify(networkInterfaces()),
  quietMs: 1_000,
  limitMs: 40_000,
};

/** False if `end` comes first. */
async function isQuietBefore(end: number, { addresses, quietMs }: Patience): Promise<boolean> {
  let last = addresses();
  let since = Date.now();
  while (Date.now() - since < quietMs) {
    if (Date.now() >= end) return false;
    await sleep(POLL_MS);
    const now = addresses();
    if (now === last) continue;
    last = now;
    since = Date.now();
  }
  return Date.now() < end;
}

/** Runs `load`, and `repeat` for as long as the change of the network ends the navigation itself. */
async function navigate(
  page: Page,
  {
    load,
    repeat,
  }: { load: () => Promise<Response | null>; repeat: () => Promise<Response | null> },
  { end, patience }: { end: number; patience: Patience },
): Promise<Response | null> {
  let next = load;
  for (;;) {
    let errorPages = 0;
    const count = (frame: Frame) => {
      if (frame === page.mainFrame() && frame.url() === ERROR_PAGE) errorPages += 1;
    };
    page.on("framenavigated", count);
    try {
      return await next();
    } catch (error) {
      if (!String(error).includes(NETWORK_CHANGED)) throw error;
      // `goto` fails before Chromium loads its error page, which would interrupt a repeat.
      if (errorPages === 0) {
        await page.waitForEvent("framenavigated", {
          predicate: () => errorPages > 0,
          timeout: ERROR_PAGE_MS,
        });
      }
      if (!(await isQuietBefore(end, patience))) {
        const seconds = patience.limitMs / 1_000;
        throw new Error(
          `The network of this machine kept changing for ${seconds} s, which ends the connections of Chromium. Containers that start or stop do that.`,
          { cause: error },
        );
      }
      next = repeat;
    } finally {
      page.off("framenavigated", count);
    }
  }
}

/** Holds for a page of a context with `javaScriptEnabled: false`, whatever its policy says. */
const isJavaScriptOff = (page: Page): Promise<boolean> =>
  page.evaluate(() => matchMedia("(scripting: none)").matches);

/** Collects the files that the newest document of the page did not get. */
function watchFiles(page: Page) {
  let requested = new Set<Request>();
  let lost: string[] = [];
  let broken: string[] = [];
  let refusedScripts: string[] = [];
  const start = (request: Request) => {
    if (request.isNavigationRequest() && request.frame() === page.mainFrame()) {
      requested = new Set();
      lost = [];
      broken = [];
      refusedScripts = [];
    } else if (FILE_TYPES.includes(request.resourceType())) requested.add(request);
  };
  const fail = (request: Request) => {
    if (!requested.has(request)) return;
    const reason = request.failure()?.errorText ?? "unknown";
    const line = `${new URL(request.url()).pathname}: ${reason}`;
    if (reason === NETWORK_CHANGED) lost = [...lost, line];
    else if (reason === REFUSED && request.resourceType() === "script")
      refusedScripts = [...refusedScripts, line];
    else broken = [...broken, line];
  };
  const answer = (response: Response) => {
    if (response.status() < 400 || !requested.has(response.request())) return;
    broken = [...broken, `${new URL(response.url()).pathname}: ${response.status()}`];
  };
  page.on("request", start);
  page.on("requestfailed", fail);
  page.on("response", answer);
  return {
    /** Lost because the network changed. */
    lost: () => lost,
    /**
     * Failed for any other reason. Without JavaScript, Chromium refuses each script that the page preloads,
     * and the page misses nothing.
     */
    async broken() {
      if (refusedScripts.length === 0 || (await isJavaScriptOff(page))) return broken;
      return [...broken, ...refusedScripts];
    },
    stop() {
      page.off("request", start);
      page.off("requestfailed", fail);
      page.off("response", answer);
    },
  };
}

/**
 * Only matters for a browser on this machine (`DEVBOARD_TEST_BROWSERS=host`): those of the container have a
 * network of their own, which does not change (browsers.ts). It protects only `page.goto()`, not
 * `page.reload()`, Back or Forward of a test.
 *
 * Repeats a navigation of this page that ended because the network changed, as soon as the network is quiet.
 * A page that opened but lost a CSS file, a script or a font for that reason is loaded again, a few times at
 * most. Nothing is repeated for another error, and a page that also misses a file for another reason fails.
 */
export function withSteadyNavigation(page: Page, patience: Patience = PATIENCE): Page {
  const goto = page.goto.bind(page);
  page.goto = async (...input) => {
    const [, { timeout, waitUntil } = {}] = input;
    const time = { end: Date.now() + patience.limitMs, patience };
    const open = () => goto(...input);
    // With a hash in the address, `goto` would stay in the document that lost its files.
    const reload = () => page.reload({ timeout, waitUntil });
    const files = watchFiles(page);
    try {
      let answer = await navigate(page, { load: open, repeat: open }, time);
      for (let reloads = 0; files.lost().length > 0; reloads += 1) {
        const broken = await files.broken();
        const canReload =
          broken.length === 0 &&
          reloads < MOST_RELOADS &&
          (await isQuietBefore(time.end, patience));
        if (!canReload) {
          const lines = [...files.lost(), ...broken].join("\n  ");
          throw new Error(`The page misses files after ${reloads} reloads:\n  ${lines}`);
        }
        answer = await navigate(page, { load: reload, repeat: open }, time);
      }
      return answer;
    } finally {
      files.stop();
    }
  };
  return page;
}
