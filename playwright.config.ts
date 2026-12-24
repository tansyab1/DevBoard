import { defineConfig, devices } from "@playwright/test";
import { runFolder } from "./tests/e2e/support/runs";
import type { HarnessOptions } from "./tests/e2e/support/test";

const SECOND = 1_000;
/** GitHub sets the second one itself, and no workflow can change it. */
const isCi = Boolean(process.env.CI || process.env.GITHUB_ACTIONS);
/** `DEVBOARD_TEST_BROWSERS=container` runs every project in the pinned container, which has all three engines. */
const browsersFrom = process.env.DEVBOARD_TEST_BROWSERS === "container" ? "container" : "host";

/**
 * Tests take their `test` from tests/e2e/support/test.ts or tests/visual/support/test.ts. The stack (web,
 * worker, database, fake GitHub) starts when the first test needs it, on free ports, and ends with the run.
 */
export default defineConfig<object, HarnessOptions>({
  globalSetup: "./tests/e2e/support/services.ts",
  // All tests share one owner, one database and one fake GitHub.
  workers: 1,
  forbidOnly: true,
  retries: 0,
  // Only ends a test that hangs. A test with the first page of a new Firefox took 23 s on this machine at
  // a load of 100, and above 170 one took 44 s and another more than 60 s.
  timeout: 180 * SECOND,
  expect: { timeout: 15 * SECOND },
  outputDir: `${runFolder()}/files`,
  reporter: [["list"], ["html", { open: "never", outputFolder: `${runFolder()}/report` }]],
  // A missing picture fails the test. Only `pnpm test:visual --update-snapshots` writes one.
  updateSnapshots: "none",
  // The one place of the reference pictures. No system in the name: all come from the pinned container.
  snapshotPathTemplate: "tests/visual/references/{testFileName}/{arg}{ext}",
  use: {
    browsersFrom,
    // The certificate comes from Caddy's own authority. tests/system/ checks it.
    ignoreHTTPSErrors: true,
    locale: "en-GB",
    timezoneId: "Asia/Bangkok",
    screenshot: "only-on-failure",
    // A trace holds the headers of every request, and so the session cookie. In CI, where files can be
    // uploaded, there is none. Here it stays in test-results/, which git ignores.
    trace: isCi ? "off" : "retain-on-failure",
  },
  projects: [
    { name: "chromium", testDir: "tests/e2e", use: devices["Desktop Chrome"] },
    { name: "firefox", testDir: "tests/e2e", use: devices["Desktop Firefox"] },
    { name: "webkit", testDir: "tests/e2e", use: devices["Desktop Safari"] },
    {
      name: "a11y",
      testDir: "tests/a11y",
      use: { ...devices["Desktop Chrome"], contextOptions: { reducedMotion: "reduce" } },
    },
    {
      name: "visual",
      testDir: "tests/visual",
      use: {
        ...devices["Desktop Chrome"],
        browsersFrom: "container",
        contextOptions: { reducedMotion: "reduce" },
      },
    },
  ],
});
