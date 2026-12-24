import react from "@vitejs/plugin-react";
import { fileURLToPath } from "node:url";
import { configDefaults, defineConfig } from "vitest/config";

const fromRoot = (path: string) => fileURLToPath(new URL(path, import.meta.url));

/** Folders whose tests sit beside the source, or have one folder per kind. */
const SOURCE = "{app,components,db,features,hooks,i18n,lib,platform,tools,worker}";

const SECOND = 1_000;
/**
 * For a test and for its hooks, which take under three seconds on a quiet machine. With a busy disk a test
 * took 29 s and a hook 15 s, because writing a key waits until the disk has it. This only ends what hangs.
 * A test of a time limit of the product states its own bound.
 */
const QUICK_TIMEOUT = 60 * SECOND;
/** Starting a PostgreSQL container or a Compose stack takes longer than Vitest's 5 seconds. */
const CONTAINER_TIMEOUT = 120 * SECOND;
const SYSTEM_TIMEOUT = 600 * SECOND;
const SIMULATION_TIMEOUT = 300 * SECOND;

export default defineConfig({
  resolve: {
    tsconfigPaths: true,
    // Outside a React server build this package throws on import.
    alias: { "server-only": fromRoot("./node_modules/server-only/empty.js") },
  },
  test: {
    exclude: [...configDefaults.exclude, "**/.next/**", "**/.claude/**"],
    restoreMocks: true,
    unstubEnvs: true,
    unstubGlobals: true,
    coverage: {
      provider: "v8",
      reporter: ["text-summary", "lcov"],
      include: [`${SOURCE}/**/*.{ts,tsx,mjs}`, "*.ts"],
      exclude: ["**/*.test.{ts,tsx}", "**/*.gen.ts", "**/*.d.ts", "*.config.ts"],
    },
    projects: [
      {
        extends: true,
        test: {
          name: "unit",
          environment: "node",
          testTimeout: QUICK_TIMEOUT,
          hookTimeout: QUICK_TIMEOUT,
          include: [
            "tests/{unit,factories,helpers,support,load}/**/*.test.ts",
            `${SOURCE}/**/*.test.ts`,
          ],
        },
      },
      {
        extends: true,
        plugins: [react()],
        test: {
          name: "component",
          environment: "jsdom",
          testTimeout: QUICK_TIMEOUT,
          hookTimeout: QUICK_TIMEOUT,
          include: [
            "tests/component/**/*.test.{ts,tsx}",
            "tests/helpers/**/*.test.tsx",
            `${SOURCE}/**/*.test.tsx`,
          ],
          setupFiles: ["tests/helpers/component-setup.ts"],
        },
      },
      {
        extends: true,
        test: {
          name: "integration",
          environment: "node",
          include: ["tests/integration/**/*.test.ts"],
          testTimeout: CONTAINER_TIMEOUT,
          hookTimeout: CONTAINER_TIMEOUT,
        },
      },
      {
        extends: true,
        test: {
          name: "simulation",
          environment: "node",
          include: ["tests/simulation/**/*.{sim,test}.ts"],
          testTimeout: SIMULATION_TIMEOUT,
        },
      },
      {
        extends: true,
        test: {
          name: "system",
          environment: "node",
          include: ["tests/system/**/*.test.ts"],
          testTimeout: SYSTEM_TIMEOUT,
          hookTimeout: SYSTEM_TIMEOUT,
          // The tests share one Compose stack and its ports.
          fileParallelism: false,
        },
      },
    ],
  },
});
