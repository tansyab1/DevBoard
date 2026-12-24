import js from "@eslint/js";
import nextConfig from "eslint-config-next";
import prettier from "eslint-config-prettier";
import jsxA11y from "eslint-plugin-jsx-a11y";
import { defineConfig, globalIgnores } from "eslint/config";
import tseslint from "typescript-eslint";

/** Limits of standards/coding-standards.md §2. Functions of about 50 lines are left to review. */
const MAX_FILE_LINES = 800;
const MAX_NESTING = 4;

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
  prettier,
);
