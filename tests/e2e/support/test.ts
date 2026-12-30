import { test as base } from "@playwright/test";
import { STACK_HOOK_MS } from "@/tests/system/support/stack";
import { BROWSERS_START_MS } from "./browsers";
import { githubControl, type GithubControl } from "./github";
import { withSteadyNavigation } from "./navigation";
import { askForBrowsers, askForStack, type RunningStack } from "./services";
import { ownerState } from "./sign-in";
import { startOutsideProxy, watchPolicy, type OutsideProxy } from "./watch";

export { expect } from "@playwright/test";

/** Time for a sign-in that first has to wait for the rate limit. */
const SIGN_IN_MS = 180_000;
const AVATARS = "https://avatars.githubusercontent.com/**";
/** One grey pixel. */
const AVATAR = Buffer.from(
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAAAAAA6fptVAAAACklEQVR4nGNoAAAAggCBd81ytgAAAABJRU5ErkJggg==",
  "base64",
);

export interface HarnessOptions {
  /**
   * Whether the tests of a file need DevBoard, and as whom: `test.use({ app: "signed-in" })` at the top.
   * Then `page.goto("/")` opens the running stack. With "none" no stack starts.
   */
  readonly app: "none" | "signed-out" | "signed-in";
  /** The browsers installed on this machine, or those of the pinned container. */
  readonly browsersFrom: "host" | "container";
}

interface WorkerFixtures extends HarnessOptions {
  readonly runningStack: RunningStack | null;
  readonly outside: OutsideProxy;
}

interface TestFixtures {
  /** The running stack. */
  readonly stack: RunningStack;
  /** Loads data into the fake GitHub and makes it fail. */
  readonly github: GithubControl;
}

/**
 * `test` of Playwright with the stack, and with two rules for every page: a violation of its Content
 * Security Policy fails the test, and so does a request to an outside host. A context that a test makes
 * with `browser.newContext()` is only held to the second one; `watchPolicy()` adds the first.
 */
export const test = base.extend<TestFixtures, WorkerFixtures>({
  app: ["none", { scope: "worker", option: true }],
  browsersFrom: ["host", { scope: "worker", option: true }],

  connectOptions: [
    async ({ browsersFrom }, provide) =>
      provide(
        browsersFrom === "container"
          ? { wsEndpoint: (await askForBrowsers()).endpoint }
          : undefined,
      ),
    { scope: "worker", timeout: BROWSERS_START_MS },
  ],

  runningStack: [
    async ({ app }, provide) => provide(app === "none" ? null : await askForStack()),
    { scope: "worker", timeout: STACK_HOOK_MS },
  ],

  outside: [
    async ({ browserName, browsersFrom }, provide, { parallelIndex }) => {
      if (browsersFrom === "container" && parallelIndex > 0) {
        throw new Error("The container with the browsers has one proxy, so it needs `workers: 1`.");
      }
      const outside = await startOutsideProxy(
        browsersFrom === "container" ? (await askForBrowsers()).proxySocket : undefined,
      );
      await provide(outside);
      await outside.close();
      // A request that a page sent while it was closing.
      try {
        outside.check();
      } catch (error) {
        throw new Error(`After a test in ${browserName} had ended`, { cause: error });
      }
    },
    { scope: "worker", timeout: BROWSERS_START_MS },
  ],

  // For the shared sign-in below, whose context is made before Playwright knows the settings of the test.
  launchOptions: [
    async ({ outside }, provide) => provide({ proxy: outside.settings }),
    { scope: "worker" },
  ],
  // For every other context, also in a file that has launch options of its own.
  proxy: async ({ outside }, provide) => provide(outside.settings),

  baseURL: async ({ runningStack }, provide) => provide(runningStack?.appUrl),

  storageState: [
    async ({ app, browser, runningStack }, provide) => {
      const isSignedIn = app === "signed-in" && runningStack !== null;
      await provide(isSignedIn ? await ownerState(browser, runningStack) : undefined);
    },
    { scope: "test", timeout: SIGN_IN_MS },
  ],

  context: async ({ context, outside }, provide) => {
    // GitHub's avatars are the one outside address that a page may show (ADR-0006).
    await context.route(AVATARS, (route) =>
      route.fulfill({ contentType: "image/png", body: AVATAR }),
    );
    const policy = await watchPolicy(context);
    outside.watchPages(context);
    await provide(context);
    await policy.check();
    outside.check();
  },

  page: async ({ page }, provide) => provide(withSteadyNavigation(page)),

  stack: async ({ runningStack }, provide) => {
    if (!runningStack)
      throw new Error('Add test.use({ app: "signed-in" }) at the top of the file.');
    await provide(runningStack);
  },

  github: async ({ stack }, provide) => provide(githubControl(stack.controlUrl)),
});
