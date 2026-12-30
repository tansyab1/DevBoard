import js from "@eslint/js";
import nextConfig from "eslint-config-next";
import prettier from "eslint-config-prettier";
import boundaries from "eslint-plugin-boundaries";
import jsxA11y from "eslint-plugin-jsx-a11y";
import { defineConfig, globalIgnores } from "eslint/config";
import tseslint from "typescript-eslint";

import { boundaryRules, boundarySettings } from "./tools/eslint-rules/boundaries.mjs";
import { devboard } from "./tools/eslint-rules/index.mjs";
import {
  DEVELOPMENT_PACKAGES,
  DOMAIN_PACKAGES,
  RUNTIME_PACKAGES,
  TYPE_PACKAGES,
} from "./tools/eslint-rules/packages.mjs";

/** Limits of standards/coding-standards.md §2. Functions of about 50 lines are left to review. */
const MAX_FILE_LINES = 800;
const MAX_NESTING = 4;

const CODE = "**/*.{ts,tsx,mjs}";
const TESTS = ["tests/**", "**/*.test.{ts,tsx}"];
/** Configuration files of tools. next.config.ts is not one of them: `web` loads it at start. */
const TOOL_CONFIGS = ["{eslint,postcss}.config.mjs", "{drizzle,playwright,vitest}.config.ts"];
/** Tools that never run in an installation. The commands of tools/github-app/ do. */
const DEVELOPMENT_TOOLS = ["tools/!(github-app)/**"];
const DEVELOPMENT = [...TESTS, ...TOOL_CONFIGS, ...DEVELOPMENT_TOOLS];

/** Files that make the interface. */
const INTERFACE = "{app,components,features,hooks,lib}/**/*.{ts,tsx}";
/** Hairlines (design-system.md §4). Every other size has a token. */
const ALLOWED_LENGTHS = ["1px"];

/** Shared code that gets the name of its process from its caller. */
const CONFIG_FROM_CALLER = ["platform/db/address.ts", "platform/logging/start.ts"];

/** ADR-0004: only `defineJob()` registers and ends jobs. */
const JOB_CALL = {
  selector:
    "CallExpression[callee.object.name=/boss$/i][callee.property.name=/^(work|fail|complete)$/]",
  message: "Register jobs with defineJob() of platform/jobs (ADR-0004).",
};
/** Architecture §8: the theme script is the only inline script. */
const HTML_OUTSIDE_SCRIPT = {
  selector:
    "JSXOpeningElement[name.name!='script'] > JSXAttribute[name.name='dangerouslySetInnerHTML']",
  message: "Only components/devboard/prose.tsx inserts stored HTML (ADR-0006).",
};
/** ADR-0006: only sanitised HTML gets the type that `Prose` accepts. */
const FORGED_HTML = {
  selector: [
    ":matches(TSAsExpression, TSTypeAssertion, TSTypePredicate) TSTypeReference[typeName.name='SanitisedHtml']",
    "ImportSpecifier[imported.name='SanitisedHtml'][local.name!='SanitisedHtml']",
  ].join(", "),
  message: "Only the Markdown pipeline and the reader of its stored result mark HTML as sanitised.",
};
/** A path that leaves its folder again hides from every list of allowed imports. */
const WAY_UP = {
  regex: String.raw`^@/(?:.*/)?\.\.(?:/|$)`,
  message: "Name the folder itself: no `..` behind the alias.",
};
/** ADR-0004: `context.write()` also stops at the end of the job, so that no late write is stored. */
const LOCK_IN_HANDLER = {
  regex: "platform/db/instance-lock$",
  importNames: ["writeWithLock", "signInWithLock", "deleteWithLock"],
  message: "A handler writes through `context.write()` of its job.",
};
/** The pipeline (T-050) and the reader of its stored result (T-051). */
const HTML_SOURCES = ["platform/markdown/**", "features/repo-content/infrastructure/documents.ts"];

export default defineConfig(
  globalIgnores([
    // Generated
    ".next/",
    "dist/",
    "coverage/",
    "playwright-report/",
    "test-results/",
    "next-env.d.ts",
    "**/*.gen.ts",
    // Documents, frozen design files and the build workflow
    ".claude/",
    "design/",
    "docs/",
    "openspec/",
    "scripts/",
    "specs/",
    "standards/",
    "templates/",
    "workflow/",
  ]),
  { linterOptions: { reportUnusedDisableDirectives: "error" } },
  js.configs.recommended,
  nextConfig,
  {
    files: ["**/*.tsx"],
    rules: jsxA11y.flatConfigs.recommended.rules,
  },
  {
    files: ["**/*.{ts,tsx}"],
    extends: [tseslint.configs.recommendedTypeChecked],
    languageOptions: {
      parserOptions: { projectService: true, tsconfigRootDir: import.meta.dirname },
    },
    rules: {
      "@typescript-eslint/no-non-null-assertion": "error",
      "@typescript-eslint/consistent-type-imports": "error",
    },
  },
  {
    rules: {
      "max-lines": ["error", { max: MAX_FILE_LINES }],
      "max-depth": ["error", MAX_NESTING],
      "no-console": "error",
      eqeqeq: "error",
    },
  },
  {
    files: [CODE],
    plugins: { boundaries, devboard },
    settings: boundarySettings,
    rules: {
      "react/no-danger": "error",
      "no-restricted-imports": ["error", { patterns: [WAY_UP] }],
      "no-restricted-syntax": ["error", JOB_CALL, FORGED_HTML],
      "devboard/no-raw-sql": "error",
      "devboard/no-process-env": "error",
      "devboard/no-direct-fetch": "error",
      "devboard/no-package-cn": "error",
      "devboard/no-foreign-config": ["error", { processes: ["web"] }],
      "devboard/allowed-packages": ["error", { packages: [...RUNTIME_PACKAGES, ...TYPE_PACKAGES] }],
    },
  },
  {
    files: [CODE],
    ignores: [...TESTS, "*.config.{ts,mjs}"],
    rules: boundaryRules,
  },
  {
    files: [INTERFACE],
    ignores: TESTS,
    rules: {
      "devboard/no-raw-visual-values": ["error", { allowedLengths: ALLOWED_LENGTHS }],
      "devboard/no-literal-text": "error",
    },
  },
  {
    // It makes the one configured `cn`.
    files: ["lib/utils.ts"],
    rules: { "devboard/no-package-cn": "off" },
  },
  {
    files: ["features/*/domain/**"],
    rules: {
      "devboard/allowed-packages": ["error", { packages: [...DOMAIN_PACKAGES, ...TYPE_PACKAGES] }],
    },
  },
  {
    files: ["app/layout.tsx"],
    rules: {
      "react/no-danger": "off",
      "no-restricted-syntax": ["error", JOB_CALL, FORGED_HTML, HTML_OUTSIDE_SCRIPT],
    },
  },
  {
    files: ["components/devboard/prose.tsx"],
    rules: { "react/no-danger": "off" },
  },
  {
    files: ["instrumentation.ts"],
    // Next.js replaces this variable at build time.
    rules: { "devboard/no-process-env": ["error", { allow: ["NEXT_RUNTIME"] }] },
  },
  {
    files: ["platform/http/security-headers.ts"],
    // The kind of the build, which Next.js replaces at build time too (ADR-0006).
    rules: { "devboard/no-process-env": ["error", { allow: ["NODE_ENV"] }] },
  },
  {
    files: ["platform/config/**"],
    rules: { "devboard/no-process-env": "off" },
  },
  {
    files: CONFIG_FROM_CALLER,
    rules: {
      "devboard/no-foreign-config": ["error", { processes: ["web"], fromCaller: true }],
    },
  },
  {
    files: ["worker/**"],
    rules: { "devboard/no-foreign-config": ["error", { processes: ["worker"] }] },
  },
  {
    files: ["worker/handlers/**"],
    ignores: TESTS,
    rules: { "no-restricted-imports": ["error", { patterns: [WAY_UP, LOCK_IN_HANDLER] }] },
  },
  {
    files: ["db/**"],
    rules: { "devboard/no-foreign-config": ["error", { processes: ["migrate"] }] },
  },
  {
    // Each tool is a process of its own, and tests check every process.
    files: ["tools/**", ...TESTS],
    rules: { "devboard/no-foreign-config": "off" },
  },
  {
    // The wrapper with the allow-list, the gateway that uses it, and the client of our own API.
    files: ["platform/http/{outbound,client}.ts", "platform/github/**"],
    rules: { "devboard/no-direct-fetch": "off" },
  },
  {
    // The migration runner executes the SQL files of db/migrations/ as they are.
    files: ["db/migrate.ts"],
    rules: { "devboard/no-raw-sql": "off" },
  },
  {
    files: ["platform/jobs/**"],
    rules: { "no-restricted-syntax": ["error", FORGED_HTML] },
  },
  {
    files: HTML_SOURCES,
    rules: { "no-restricted-syntax": ["error", JOB_CALL] },
  },
  {
    files: TESTS,
    rules: { "no-restricted-syntax": "off" },
  },
  {
    files: DEVELOPMENT,
    rules: {
      "devboard/no-raw-sql": "off",
      "devboard/no-process-env": "off",
      "devboard/no-direct-fetch": "off",
      "devboard/allowed-packages": [
        "error",
        { packages: [...RUNTIME_PACKAGES, ...TYPE_PACKAGES, ...DEVELOPMENT_PACKAGES] },
      ],
    },
  },
  prettier,
);
