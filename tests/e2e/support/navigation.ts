import { networkInterfaces } from "node:os";
import { setTimeout as sleep } from "node:timers/promises";
import type { Frame, Page } from "@playwright/test";

/**
 * Chromium ends its HTTP/2 connections with this error when any address of this machine changes, and
 * starting or removing a container of another run or project does that, several times within seconds.
 */
const NETWORK_CHANGED = "net::ERR_NETWORK_CHANGED";
/** What Chromium loads after a navigation that failed. */
const ERROR_PAGE = "chrome-error://chromewebdata/";
const ERROR_PAGE_MS = 15_000;
const POLL_MS = 50;

export interface Patience {
  /** The addresses of this machine. The browsers have the same ones, also those in the container. */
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

/**
 * Repeats a navigation of this page that ended for that reason only, as soon as the network is quiet. Every
 * other error stays an error.
 */
export function withSteadyNavigation(page: Page, patience: Patience = PATIENCE): Page {
  const goto = page.goto.bind(page);
  page.goto = async (...input) => {
    const end = Date.now() + patience.limitMs;
    for (;;) {
      let errorPages = 0;
      const count = (frame: Frame) => {
        if (frame === page.mainFrame() && frame.url() === ERROR_PAGE) errorPages += 1;
      };
      page.on("framenavigated", count);
      try {
        return await goto(...input);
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
      } finally {
        page.off("framenavigated", count);
      }
    }
  };
  return page;
}
