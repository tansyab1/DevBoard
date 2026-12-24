import { beforeAll, describe, expect, test } from "vitest";

import { lintProject } from "./testing/lint-project";

const LINT_TIMEOUT = 120_000;
const BOUNDARY = "boundaries/dependencies";

/** Files to import. Their paths are the ones that specs/tasks.md declares. */
const TARGETS = [
  "app/api/_route/define-route.ts",
  "components/devboard/empty-state.ts",
  "components/ui/button.ts",
  "db/migrate.ts",
  "features/inbox/application/index.ts",
  "features/inbox/application/list.ts",
  "features/inbox/application/ports/waiting.ts",
  "features/inbox/domain/waiting.ts",
  "features/inbox/infrastructure/list.ts",
  "features/inbox/ui/list/list.ts",
  "features/usage/application/index.ts",
  "features/usage/application/totals.ts",
  "features/usage/domain/events.ts",
  "features/usage/infrastructure/events.ts",
  "features/usage/ui/panel.ts",
  "hooks/use-mobile.ts",
  "i18n/request.ts",
  "lib/utils.ts",
  "platform/config/index.ts",
  "platform/db/index.ts",
  "platform/github/gateway.ts",
  "platform/http/api-types.gen.ts",
  "platform/http/client.ts",
  "platform/http/outbound.ts",
  "platform/seal/index.ts",
  "tests/factories/app.ts",
  "tools/fake-github/server.ts",
  "worker/register.ts",
];

type Case = [name: string, from: string, to: string];

const ALLOWED: Case[] = [
  ["app/ may import a feature ui", "app/(owner)/inbox/page.tsx", "features/inbox/ui/list/list"],
  [
    "app/ connects an adapter",
    "app/api/v1/inbox-items/route.ts",
    "features/inbox/infrastructure/list",
  ],
  [
    "app/ calls a use case",
    "app/(owner)/_slots/inbox-badge.tsx",
    "features/inbox/application/list",
  ],
  ["app/ uses the HTTP kit", "app/healthz/route.ts", "app/api/_route/define-route"],
  [
    "a slot below [owner]/[repo] imports a feature ui",
    "app/(owner)/apps/[owner]/[repo]/_slots/response-time.tsx",
    "features/inbox/ui/list/list",
  ],
  ["proxy.ts uses platform", "proxy.ts", "platform/config/index"],
  ["instrumentation.ts uses platform", "instrumentation.ts", "platform/config/index"],
  ["a primitive uses a hook", "components/ui/sidebar.tsx", "hooks/use-mobile"],
  ["a composition uses a primitive", "components/devboard/app-card.tsx", "components/ui/button"],
  ["a composition uses the API client", "components/devboard/score.tsx", "platform/http/client"],
  ["ui uses its use case", "features/inbox/ui/a.tsx", "features/inbox/application/list"],
  ["ui uses its rules", "features/inbox/ui/b.tsx", "features/inbox/domain/waiting"],
  ["ui uses the API client", "features/inbox/ui/c.tsx", "platform/http/client"],
  ["ui uses the API types", "features/inbox/ui/d.tsx", "platform/http/api-types.gen"],
  [
    "application uses its domain",
    "features/inbox/application/a.ts",
    "features/inbox/domain/waiting",
  ],
  ["application uses platform", "features/inbox/application/b.ts", "platform/db/index"],
  [
    "a feature uses the index of another one",
    "features/inbox/application/c.ts",
    "features/usage/application/index",
  ],
  [
    "a port connects its own adapter",
    "features/usage/application/ports/record-event.ts",
    "features/usage/infrastructure/events",
  ],
  [
    "an adapter implements its port",
    "features/inbox/infrastructure/a.ts",
    "features/inbox/application/ports/waiting",
  ],
  ["domain uses its own files", "features/inbox/domain/a.ts", "features/inbox/domain/waiting"],
  [
    "the GitHub gateway stores usage events",
    "platform/github/budget/index.ts",
    "features/usage/application/index",
  ],
  ["the worker calls a use case", "worker/handlers/a.ts", "features/usage/application/totals"],
  [
    "the worker connects an adapter",
    "worker/handlers/b.ts",
    "features/usage/infrastructure/events",
  ],
  ["the restore calls a use case", "db/after-restore.ts", "features/usage/application/totals"],
  ["a tool uses platform", "tools/github-app/seal-key.ts", "platform/config/index"],
  ["the worker opens the App key", "worker/open-key.ts", "platform/seal/index"],
  ["a setup command seals the App key", "tools/github-app/register.ts", "platform/seal/index"],
  ["sealing uses platform", "platform/seal/app-key.ts", "platform/config/index"],
  ["a test beside its source may import helpers", "lib/a.test.ts", "tests/factories/app"],
  [
    "a test may import every layer",
    "tests/integration/a.test.ts",
    "features/inbox/infrastructure/list",
  ],
];

const REFUSED: Case[] = [
  [
    "a feature import that skips application/index.ts",
    "features/inbox/application/x1.ts",
    "features/usage/application/totals",
  ],
  [
    "a feature may not import another feature ui",
    "features/inbox/ui/x2.tsx",
    "features/usage/ui/panel",
  ],
  [
    "a feature may not import another feature domain",
    "features/inbox/domain/x3.ts",
    "features/usage/domain/events",
  ],
  [
    "a feature may not import another feature infrastructure",
    "features/inbox/infrastructure/x4.ts",
    "features/usage/infrastructure/events",
  ],
  ["domain may not import platform", "features/inbox/domain/x5.ts", "platform/db/index"],
  [
    "domain may not import application",
    "features/inbox/domain/x6.ts",
    "features/inbox/application/list",
  ],
  [
    "application may not import infrastructure",
    "features/inbox/application/x7.ts",
    "features/inbox/infrastructure/list",
  ],
  [
    "application may not import ui",
    "features/inbox/application/x8.ts",
    "features/inbox/ui/list/list",
  ],
  [
    "ui may not import infrastructure",
    "features/inbox/ui/x9.tsx",
    "features/inbox/infrastructure/list",
  ],
  ["ui may not import server modules", "features/inbox/ui/x10.tsx", "platform/db/index"],
  ["a feature may not import app/", "features/inbox/ui/x11.tsx", "app/api/_route/define-route"],
  ["platform may not import a feature", "platform/jobs/x12.ts", "features/usage/application/index"],
  [
    "the GitHub gateway may import no other feature",
    "platform/github/x13.ts",
    "features/inbox/application/index",
  ],
  ["a primitive may not import a feature", "components/ui/x14.tsx", "features/inbox/ui/list/list"],
  [
    "a primitive may not import a composition",
    "components/ui/x15.tsx",
    "components/devboard/empty-state",
  ],
  [
    "a composition may not import a feature",
    "components/devboard/x16.tsx",
    "features/inbox/domain/waiting",
  ],
  ["app/ may not import the worker", "app/x17.ts", "worker/register"],
  ["the worker may not import a feature ui", "worker/x18.ts", "features/inbox/ui/list/list"],
  ["lib may not import platform", "lib/x19.ts", "platform/db/index"],
  ["runtime code may not import a test file", "platform/x20.ts", "tests/factories/app"],
  ["runtime code may not import a tool", "app/x21.ts", "tools/fake-github/server"],
  // Architecture §8: `web` never holds APP_ENCRYPTION_KEY. These are all ways from `web` to the seal.
  ["app/ may not open the seal", "app/x22.ts", "platform/seal/index"],
  ["a root entry may not open the seal", "instrumentation-client.ts", "platform/seal/index"],
  ["a use case may not open the seal", "features/inbox/application/x23.ts", "platform/seal/index"],
  [
    "an adapter may not open the seal",
    "features/inbox/infrastructure/x24.ts",
    "platform/seal/index",
  ],
  [
    "a port may not open the seal",
    "features/inbox/application/ports/x25.ts",
    "platform/seal/index",
  ],
  ["other platform code may not open the seal", "platform/http/x26.ts", "platform/seal/index"],
  ["the GitHub gateway may not open the seal", "platform/github/x27.ts", "platform/seal/index"],
];

/** Every way to name a module. */
const FORMS: [name: string, path: string, code: string][] = [
  ["a relative path", "lib/form-1.ts", `export * from "../platform/db/index";`],
  ["a re-export", "lib/form-2.ts", `export { value } from "@/platform/db/index";`],
  ["a dynamic import", "lib/form-3.ts", `export const load = () => import("@/platform/db/index");`],
  ["a type import", "lib/form-4.ts", `export type { Value } from "@/platform/db/index";`],
];

const importing = (to: string) =>
  `import { value } from "@/${to}";\n\nexport const used = value;\n`;

let findings: Map<string, string[]>;

beforeAll(async () => {
  findings = await lintProject({
    ...Object.fromEntries(
      TARGETS.map((path) => [
        path,
        "export type Value = number;\nexport const value: Value = 1;\n",
      ]),
    ),
    ...Object.fromEntries([...ALLOWED, ...REFUSED].map(([, from, to]) => [from, importing(to)])),
    ...Object.fromEntries(FORMS.map(([, path, code]) => [path, code])),
    "messages/en.json": "{}\n",
    "i18n/catalogue.ts": `import messages from "@/messages/en.json";\n\nexport const value = messages;\n`,
    "i18n/second.ts": `export const load = () => import("../messages/en.json");\n`,
    "i18n/second.test.ts": `import messages from "@/messages/en.json";\n\nexport const used = messages;\n`,
    "i18n/reader.ts": importing("i18n/catalogue"),
    "app/x.tsx": `import messages from "@/messages/en.json";\n\nexport const used = messages;\n`,
    "app/y.tsx": importing("i18n/request"),
    "features/inbox/domain/catalogue.ts": `export const load = () => import("@/messages/en.json");\n`,
    "services/mail.ts": "export const value = 1;\n",
  });
}, LINT_TIMEOUT);

describe("module boundaries of architecture §5", () => {
  test.each(ALLOWED)("allows: %s", (_name, from) => {
    expect(findings.get(from)).toEqual([]);
  });

  test.each(REFUSED)("reports: %s", (_name, from) => {
    expect(findings.get(from)).toEqual([BOUNDARY]);
  });

  test.each(FORMS)("reports %s", (_name, path) => {
    expect(findings.get(path)).toEqual([BOUNDARY]);
  });

  // i18n/catalogue.ts has `server-only`. A second loader without it would send every text to the browser.
  test("only i18n/catalogue.ts and tests load the messages, and i18n/ gets them from there", () => {
    expect(findings.get("i18n/catalogue.ts")).toEqual([]);
    expect(findings.get("i18n/second.test.ts")).toEqual([]);
    expect(findings.get("i18n/reader.ts")).toEqual([]);
    expect(findings.get("i18n/second.ts")).toEqual([BOUNDARY]);
  });

  test("other folders do not load the messages, and app/ gets them from i18n/", () => {
    expect(findings.get("app/y.tsx")).toEqual([]);
    expect(findings.get("app/x.tsx")).toEqual([BOUNDARY]);
    expect(findings.get("features/inbox/domain/catalogue.ts")).toEqual([BOUNDARY]);
  });

  test("reports a file outside the folders of architecture §5", () => {
    expect(findings.get("services/mail.ts")).toEqual(["boundaries/no-unknown-files"]);
  });
});
