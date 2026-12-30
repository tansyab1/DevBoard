/**
 * Packages that code may import. The names come from ADR-0001 and, for the helpers that its choices
 * need, from the report of T-001. A new package needs a change of the ADR first.
 */

/** Pure parsers and validators: `features/<name>/domain` has no framework, database or network. */
export const DOMAIN_PACKAGES = [
  "remark-gfm",
  "remark-parse",
  "smol-toml",
  "unified",
  "unist-util-visit",
  "yaml",
  "zod",
];

/** In a production install, so `web`, `worker` and the operating commands may import them. */
export const RUNTIME_PACKAGES = [
  ...DOMAIN_PACKAGES,
  "@fontsource-variable/inter",
  "@fontsource-variable/jetbrains-mono",
  "@hookform/resolvers",
  "@octokit/core",
  "@prometheus-io/client",
  "@tanstack/react-query",
  "@tanstack/react-table",
  "@tanstack/react-virtual",
  "class-variance-authority",
  "cmdk",
  "cn",
  "drizzle-orm",
  "jose",
  "lucide-react",
  "next",
  "next-intl",
  "oauth4webapi",
  "pg",
  "pg-boss",
  "pino",
  "radix-ui",
  "rate-limiter-flexible",
  "react",
  "react-dom",
  "react-hook-form",
  "react-is",
  "recharts",
  "rehype-sanitize",
  "rehype-stringify",
  "remark-rehype",
  "server-only",
  "sonner",
  "tsx",
];

/** Syntax tree types without code of their own (`@types/hast`, `@types/mdast`). */
export const TYPE_PACKAGES = ["hast", "mdast"];

/**
 * Only for tests, development tools and the configuration files of tools: every `devDependencies`
 * entry of `package.json`. `k6` is the program of `@types/k6`.
 */
export const DEVELOPMENT_PACKAGES = [
  "@axe-core/playwright",
  "@eslint/js",
  "@lhci/cli",
  "@playwright/test",
  "@redocly/cli",
  "@size-limit/file",
  "@tailwindcss/postcss",
  "@testcontainers/postgresql",
  "@testing-library/dom",
  "@testing-library/jest-dom",
  "@testing-library/react",
  "@testing-library/user-event",
  "@vitejs/plugin-react",
  "@vitest/coverage-v8",
  "ajv",
  "ajv-formats",
  "axe-core",
  "drizzle-kit",
  "esbuild",
  "eslint",
  "eslint-config-next",
  "eslint-config-prettier",
  "eslint-import-resolver-typescript",
  "eslint-plugin-boundaries",
  "eslint-plugin-jsx-a11y",
  "jsdom",
  "k6",
  "msw",
  "openapi-typescript",
  "postcss",
  "prettier",
  "shadcn",
  "size-limit",
  "style-dictionary",
  "tailwindcss",
  "testcontainers",
  "tw-animate-css",
  "typescript",
  "typescript-eslint",
  "vite",
  "vitest",
];
