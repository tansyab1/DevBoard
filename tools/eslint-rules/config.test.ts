import { beforeAll, describe, expect, test } from "vitest";

import { lintProject } from "./testing/lint-project";

const LINT_TIMEOUT = 120_000;

const ENV = "export const value = process.env.VALUE;\n";
const FETCH = `export const load = () => fetch("/healthz");\n`;
const SQL = `declare const sql: { raw(text: string): string };\nexport const query = sql.raw("select 1");\n`;
const COLOR = `export const Box = () => <div className="text-[#fff]" />;\n`;
const LENGTH = `export const Box = () => <div className="w-[37px]" />;\n`;
const TEXT = `export const Box = () => <p>Save</p>;\n`;
const HTML = `export const Box = ({ html }: { html: string }) => (
  <div dangerouslySetInnerHTML={{ __html: html }} />
);\n`;
const SCRIPT = `export const Theme = ({ code, nonce }: { code: string; nonce: string }) => (
  <script nonce={nonce} dangerouslySetInnerHTML={{ __html: code }} />
);\n`;
const JOB = `declare const boss: { work(name: string): void };\nboss.work("app-sync");\nexport {};\n`;
const SANITISED = `export type SanitisedHtml = string & { readonly __brand: "SanitisedHtml" };\n`;
const BRAND = `import type { SanitisedHtml } from "@/lib/sanitised-html";\n\n`;
const CAST = `${BRAND}export const mark = (text: string) => text as SanitisedHtml;\n`;
const CAST_ROW = `${BRAND}export const mark = (row: { html: string }) => row as { html: SanitisedHtml };\n`;
const GUARD = `${BRAND}export const isSafe = (text: string): text is SanitisedHtml => text !== "";\n`;
const RENAMED = `import type { SanitisedHtml as Html } from "@/lib/sanitised-html";

export const mark = (text: string) => text as Html;\n`;
const USE = `${BRAND}export const measure = (html: SanitisedHtml): number => html.length;\n`;
const CONFIG = "export const getConfig = (name: string): unknown => name;\n";
const LOCK = ["readInstanceState", "writeWithLock", "deleteWithLock"]
  .map((name) => `export const ${name} = (): void => undefined;\n`)
  .join("");
const configOf = (name: string) =>
  `import { getConfig } from "@/platform/config";\n\nexport const config = getConfig(${name});\n`;
const CALLER = `import { getConfig } from "@/platform/config";

export const start = (name: "web" | "worker"): unknown => getConfig(name);\n`;
const lockImport = (name: string, from = "@/platform/db/instance-lock") =>
  `import { ${name} } from "${from}";\n\nexport const value: unknown = ${name};\n`;
const importOf = (name: string) => `import value from "${name}";\n\nexport default value;\n`;

type Case = [rule: string, path: string, code: string];

const REPORTED: Case[] = [
  ["devboard/no-raw-visual-values", "components/ui/color.tsx", COLOR],
  ["devboard/no-raw-visual-values", "features/inbox/ui/length.tsx", LENGTH],
  ["devboard/no-raw-visual-values", "app/(owner)/length.tsx", LENGTH],
  ["devboard/no-raw-visual-values", "lib/color.ts", `export const accent = "#ff0000";\n`],
  ["devboard/no-literal-text", "components/devboard/text.tsx", TEXT],
  ["devboard/no-literal-text", "features/inbox/ui/text.tsx", TEXT],
  ["devboard/no-literal-text", "app/(owner)/text.tsx", TEXT],
  ["devboard/no-raw-sql", "features/inbox/infrastructure/sql.ts", SQL],
  ["devboard/no-raw-sql", "platform/db/sql.ts", SQL],
  ["devboard/no-raw-sql", "worker/sql.ts", SQL],
  ["devboard/no-process-env", "app/env.ts", ENV],
  ["devboard/no-process-env", "platform/db/env.ts", ENV],
  ["devboard/no-process-env", "platform/http/security-headers.ts", ENV],
  ["devboard/no-process-env", "worker/env.ts", ENV],
  ["devboard/no-process-env", "db/env.ts", ENV],
  ["devboard/no-process-env", "instrumentation.ts", ENV],
  ["devboard/no-process-env", "next.config.ts", ENV],
  ["devboard/no-process-env", "tools/github-app/env.ts", ENV],
  ["devboard/no-direct-fetch", "features/inbox/ui/fetch.ts", FETCH],
  ["devboard/no-direct-fetch", "features/packages/infrastructure/fetch.ts", FETCH],
  ["devboard/no-direct-fetch", "worker/fetch.ts", FETCH],
  ["devboard/no-direct-fetch", "tools/github-app/fetch.ts", FETCH],
  ["devboard/no-direct-fetch", "platform/http/respond.ts", FETCH],
  ["devboard/no-direct-fetch", "platform/http/other/client.ts", FETCH],
  ["devboard/allowed-packages", "app/font.ts", importOf("next/font/google")],
  ["devboard/allowed-packages", "lib/package.ts", importOf("lodash")],
  ["devboard/allowed-packages", "platform/http/package.ts", importOf("msw")],
  ["devboard/allowed-packages", "app/postcss.ts", importOf("@tailwindcss/postcss")],
  ["devboard/allowed-packages", "tools/github-app/package.ts", importOf("msw")],
  ["devboard/allowed-packages", "tests/unit/package.test.ts", importOf("lodash")],
  ["devboard/allowed-packages", "features/inbox/domain/react.ts", importOf("react")],
  ["devboard/allowed-packages", "features/inbox/domain/next.ts", importOf("next/headers")],
  ["devboard/allowed-packages", "features/inbox/domain/drizzle.ts", importOf("drizzle-orm")],
  ["devboard/no-package-cn", "components/ui/button.tsx", importOf("cn")],
  ["devboard/no-package-cn", "features/inbox/ui/cn.ts", importOf("cn/config")],
  ["devboard/no-package-cn", "lib/other.ts", importOf("cn")],
  ["devboard/no-package-cn", "tests/component/cn.test.tsx", importOf("cn")],
  ["devboard/no-foreign-config", "app/config.ts", configOf(`"worker"`)],
  ["devboard/no-foreign-config", "app/setup.ts", configOf(`"github-setup"`)],
  ["devboard/no-foreign-config", "proxy.ts", configOf(`"worker"`)],
  ["devboard/no-foreign-config", "features/inbox/infrastructure/config.ts", configOf(`"worker"`)],
  ["devboard/no-foreign-config", "platform/github/config.ts", configOf(`"worker"`)],
  ["devboard/no-foreign-config", "platform/db/address.ts", configOf(`"migrate"`)],
  ["devboard/no-foreign-config", "worker/web.ts", configOf(`"web"`)],
  ["devboard/no-foreign-config", "db/config.ts", configOf(`"worker"`)],
  ["react/no-danger", "features/repo-content/ui/html.tsx", HTML],
  ["react/no-danger", "components/ui/chart.tsx", HTML],
  ["no-restricted-imports", "app/(owner)/parent.ts", importOf("@/lib/../platform/config")],
  ["no-restricted-imports", "app/(owner)/top.ts", importOf("@/../platform/config")],
  ["no-restricted-imports", "worker/handlers/up.ts", importOf("@/lib/../platform/config")],
  ["no-restricted-imports", "worker/handlers/write.ts", lockImport("writeWithLock")],
  [
    "no-restricted-imports",
    "worker/handlers/near.ts",
    lockImport("writeWithLock", "../../platform/db/instance-lock"),
  ],
  ["no-restricted-imports", "worker/handlers/delete.ts", lockImport("deleteWithLock")],
  ["no-restricted-syntax", "app/layout.tsx", HTML],
  ["no-restricted-syntax", "worker/handlers/job.ts", JOB],
  ["no-restricted-syntax", "features/repo-content/ui/cast.tsx", CAST],
  ["no-restricted-syntax", "features/repo-content/infrastructure/other.ts", CAST],
  ["no-restricted-syntax", "components/devboard/cast.tsx", CAST],
  ["no-restricted-syntax", "app/(owner)/cast.tsx", CAST],
  ["no-restricted-syntax", "platform/jobs/cast.ts", CAST],
  ["no-restricted-syntax", "worker/handlers/row.ts", CAST_ROW],
  ["no-restricted-syntax", "lib/guard.ts", GUARD],
  ["no-restricted-syntax", "features/portfolio/ui/renamed.ts", RENAMED],
];

const ACCEPTED: Case[] = [
  ["devboard/no-raw-visual-values", "tests/component/color.test.tsx", COLOR],
  ["devboard/no-raw-visual-values", "components/ui/box.test.tsx", LENGTH],
  ["devboard/no-literal-text", "features/inbox/ui/box.test.tsx", TEXT],
  ["devboard/no-raw-sql", "tests/integration/sql.test.ts", SQL],
  ["devboard/no-raw-sql", "db/migrate.ts", SQL],
  ["devboard/no-process-env", "platform/config/index.ts", ENV],
  ["devboard/no-process-env", "platform/logging/env.test.ts", ENV],
  ["devboard/no-process-env", "tests/system/env.ts", ENV],
  ["devboard/no-process-env", "tools/fake-github/env.ts", ENV],
  ["devboard/no-process-env", "playwright.config.ts", ENV],
  ["devboard/no-process-env", "drizzle.config.ts", ENV],
  ["devboard/no-direct-fetch", "platform/http/outbound.ts", FETCH],
  ["devboard/no-direct-fetch", "platform/http/client.ts", FETCH],
  ["devboard/no-direct-fetch", "platform/github/gateway.ts", FETCH],
  ["devboard/no-direct-fetch", "tests/integration/fetch.test.ts", FETCH],
  ["devboard/allowed-packages", "tests/unit/msw.test.ts", importOf("msw")],
  ["devboard/allowed-packages", "tools/tokens/styles.test.ts", importOf("@tailwindcss/postcss")],
  ["devboard/allowed-packages", "tools/tokens/styles.ts", importOf("@tailwindcss/postcss")],
  ["devboard/allowed-packages", "tools/tokens/tokens.test.ts", importOf("style-dictionary")],
  ["devboard/allowed-packages", "features/inbox/domain/schema.ts", importOf("zod")],
  ["devboard/no-package-cn", "lib/utils.ts", importOf("cn/config")],
  ["devboard/no-foreign-config", "app/web.ts", configOf(`"web"`)],
  ["devboard/no-foreign-config", "platform/logging/start.ts", CALLER],
  ["devboard/no-foreign-config", "worker/config.ts", configOf(`"worker"`)],
  ["devboard/no-foreign-config", "db/runner.ts", configOf(`"migrate"`)],
  ["devboard/no-foreign-config", "tools/github-app/config.ts", configOf(`"github-setup"`)],
  ["devboard/no-foreign-config", "tools/github-app/worker.ts", configOf(`"worker"`)],
  ["devboard/no-foreign-config", "worker/config.test.ts", configOf(`"github-setup"`)],
  ["react/no-danger", "components/devboard/prose.tsx", HTML],
  ["no-restricted-imports", "app/(owner)/child.ts", importOf("@/platform/config")],
  ["no-restricted-imports", "app/(owner)/beside.ts", importOf("../(owner)/child")],
  ["no-restricted-imports", "worker/handlers/read.ts", lockImport("readInstanceState")],
  ["no-restricted-imports", "worker/heartbeat.ts", lockImport("writeWithLock")],
  ["no-restricted-imports", "worker/handlers/write.test.ts", lockImport("writeWithLock")],
  ["no-restricted-syntax", "platform/jobs/define-job.ts", JOB],
  ["no-restricted-syntax", "platform/markdown/pipeline.ts", CAST],
  ["no-restricted-syntax", "features/repo-content/infrastructure/documents.ts", CAST],
  ["no-restricted-syntax", "components/devboard/cast.test.tsx", CAST],
  ["no-restricted-syntax", "features/repo-content/ui/use.ts", USE],
];

let findings: Map<string, string[]>;
let layout: Map<string, string[]>;

beforeAll(async () => {
  [findings, layout] = await Promise.all([
    lintProject({
      "platform/config.ts": CONFIG,
      "platform/db/instance-lock.ts": LOCK,
      "lib/sanitised-html.ts": SANITISED,
      ...Object.fromEntries([...REPORTED, ...ACCEPTED].map(([, path, code]) => [path, code])),
    }),
    lintProject({
      "tests/fixtures/http/answer.json": "{}\n",
      "app/theme.css": ":root {}\n",
      "app/layout.tsx": SCRIPT,
      "instrumentation.ts": `export const isNode = process.env.NEXT_RUNTIME === "nodejs";\n`,
      "platform/http/security-headers.ts": `export const isBuilt = process.env.NODE_ENV === "production";\n`,
    }),
  ]);
}, LINT_TIMEOUT);

describe("eslint.config.mjs", () => {
  test.each(REPORTED)("%s reports %s", (rule, path) => {
    expect(findings.get(path)).toEqual([rule]);
  });

  test.each(ACCEPTED)("%s accepts %s", (_rule, path) => {
    expect(findings.get(path)).toEqual([]);
  });

  test("leaves files that are not code alone", () => {
    expect([...layout.keys()].sort()).toEqual([
      "app/layout.tsx",
      "instrumentation.ts",
      "platform/http/security-headers.ts",
    ]);
  });

  test("app/layout.tsx may hold the inline theme script", () => {
    expect(layout.get("app/layout.tsx")).toEqual([]);
  });

  test("instrumentation.ts may read NEXT_RUNTIME, which Next.js replaces at build time", () => {
    expect(layout.get("instrumentation.ts")).toEqual([]);
  });

  test("the security headers may read NODE_ENV, the kind of the build", () => {
    expect(layout.get("platform/http/security-headers.ts")).toEqual([]);
  });
});
