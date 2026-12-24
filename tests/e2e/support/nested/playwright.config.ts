import { fileURLToPath } from "node:url";
import { defineConfig, devices } from "@playwright/test";
import config from "../../../../playwright.config";

/** The settings of the real suites, for tests that must fail. */
export default defineConfig({
  ...config,
  globalSetup: [],
  testDir: fileURLToPath(new URL(".", import.meta.url)),
  testMatch: /\.nested\.ts$/,
  reporter: "json",
  projects: [{ name: "nested", use: devices["Desktop Chrome"] }],
});
