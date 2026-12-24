import { defineConfig, devices } from "@playwright/test";

/** T-023 adds the stack (web, worker, database, fake GitHub) that these projects run against. */
export default defineConfig({
  forbidOnly: true,
  retries: 0,
  reporter: [["list"], ["html", { open: "never" }]],
  use: { trace: "retain-on-failure" },
  projects: [
    { name: "chromium", testDir: "tests/e2e", use: devices["Desktop Chrome"] },
    { name: "firefox", testDir: "tests/e2e", use: devices["Desktop Firefox"] },
    { name: "webkit", testDir: "tests/e2e", use: devices["Desktop Safari"] },
    { name: "a11y", testDir: "tests/a11y", use: devices["Desktop Chrome"] },
    { name: "visual", testDir: "tests/visual", use: devices["Desktop Chrome"] },
  ],
});
