import type { Page } from "@playwright/test";

/**
 * Chromium ends its connections with this error when any network of this machine changes, and starting or
 * removing a container of another run or project does that.
 */
const NETWORK_CHANGED = "net::ERR_NETWORK_CHANGED";
const MOST_TRIES = 3;

/** Repeats a navigation of this page that ended for that reason only. Every other error stays an error. */
export function withSteadyNavigation(page: Page): Page {
  const goto = page.goto.bind(page);
  page.goto = async (...input) => {
    for (let tries = 1; ; tries += 1) {
      try {
        return await goto(...input);
      } catch (error) {
        if (tries === MOST_TRIES || !String(error).includes(NETWORK_CHANGED)) throw error;
      }
    }
  };
  return page;
}
