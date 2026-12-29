import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import { defineRoute, type Route } from "@/app/api/_route/define-route";
import { logger } from "@/platform/logging";
import { noContent } from "@/platform/http/respond";
import { expectContractResponse } from "@/tests/helpers/contract";
import {
  inspectApp,
  inspectRoot,
  isServerAction,
  PUBLIC_ROUTES,
  readFiles,
  readSources,
  type SourceFile,
} from "@/tests/support/route-inventory";

const ROOT = join(import.meta.dirname, "..", "..");
const KIT = 'import { defineRoute } from "@/app/api/_route/define-route";\n';
const GUARD = 'import { requireOwnerPage } from "@/features/auth/infrastructure/owner-page";\n';
const EVENTS = "app/api/v1/usage-events/route.ts";
const PAGE = "app/(owner)/inbox/page.tsx";

const problemsOf = (path: string, source = "") => inspectApp([{ path, source }]).problems;
const event = (definition: string) => `${KIT}export const POST = defineRoute({ ${definition} });`;
const owned = 'route: "/api/v1/usage-events", handler';

describe("this app", () => {
  const { entries, problems } = inspectApp(readFiles(ROOT, ["app"]));

  test("every file under app/ is accounted for", () => {
    expect(problems).toEqual([]);
    expect(entries.map(({ file }) => file)).toEqual(
      expect.arrayContaining([
        "app/healthz/route.ts",
        "app/readyz/route.ts",
        "app/(owner)/page.tsx",
      ]),
    );
  });

  test("the public list is the one of ADR-0003", () => {
    expect([...PUBLIC_ROUTES.keys()].toSorted()).toEqual(
      [
        "/sign-in",
        "/access-denied",
        "/auth/github/start",
        "/auth/github/callback",
        "/api/webhooks/github",
        "/api/v1/instance/deletion/{deletionId}",
        "/healthz",
        "/readyz",
      ].toSorted(),
    );
  });

  test("no file has a server action, which would be an entry point without a route", () => {
    const files = readSources(ROOT);
    const folders = new Set(files.map(({ path }) => path.split("/")[0]));

    expect(files.length).toBeGreaterThan(50);
    for (const name of ["app", "db", "features", "platform", "scripts", "tools", "worker"]) {
      expect(folders).toContain(name);
    }
    expect(folders).toContain("instrumentation.ts");
    expect(files.filter(isServerAction).map(({ path }) => path)).toEqual([]);
  });

  test("nothing else answers requests: no other routers, public files, extensions or rewrites", () => {
    expect(inspectRoot(ROOT)).toEqual([]);
    expect(readFileSync(join(ROOT, "next.config.ts"), "utf8")).not.toMatch(
      /pageExtensions|rewrites/,
    );
  });

  test("every handler has the access that its file declares, and an owner's one answers 401, or 303 for the one page", async () => {
    stubSettings();
    const handlers = entries.flatMap(({ file, methods }) =>
      Object.entries(methods).map(([method, access]) => ({ file, method, access })),
    );
    expect(handlers.length).toBeGreaterThanOrEqual(2);
    for (const { file, method, access } of handlers) {
      const routes = (await import(join(ROOT, file))) as Record<string, Route>;
      expect(routes[method]?.access).toBe(access);
      if (access !== "owner") continue;
      const { status, headers } = await call(routes[method], method);
      // The browser opens this one as a page (R-003). Nothing else may answer without a refusal.
      const isPage = file === "app/github/setup/route.ts" && method === "GET";
      expect([status, headers.get("location")], file).toEqual(
        isPage ? [303, "/sign-in"] : [401, null],
      );
    }
  });
});

describe("a route handler", () => {
  test("without an access it is for the owner", () => {
    const { entries, problems } = inspectApp([{ path: EVENTS, source: event(owned) }]);

    expect(problems).toEqual([]);
    expect(entries).toEqual([
      { file: EVENTS, url: "/api/v1/usage-events", kind: "route", methods: { POST: "owner" } },
    ]);
  });

  test("parameters, groups and escaped names are part of the path or not, as in Next.js", () => {
    const source = `${KIT}export const PATCH = defineRoute({ route: "/api/v1/apps/{appId}", handler });`;

    expect(problemsOf("app/(x)/api/v1/apps/[appId]/route.ts", source)).toEqual([]);
    expect(problemsOf("app/%61pi/v1/apps/[appId]/route.ts", source)).toEqual([]);
  });

  test.each([
    ["a plain function", "export function GET() { return Response.json({}); }"],
    ["an async function", "export async function POST() { return new Response(); }"],
    ["a plain arrow function", "export const GET = () => new Response();"],
    [
      "defineRoute only in a comment",
      '// defineRoute({ access: "owner" })\nexport const GET = () => x;',
    ],
    ["defineRoute only in a text", 'export const GET = () => new Response("defineRoute({})");'],
    [
      "a second method beside a good one",
      `${event(owned)}\nexport async function DELETE() { return new Response(); }`,
    ],
    [
      "its own defineRoute",
      `const defineRoute = (x) => x.handler;\n${event(owned).slice(KIT.length)}`,
    ],
    [
      "a defineRoute from elsewhere",
      event(owned).replace("@/app/api/_route/define-route", "@/lib/other"),
    ],
    [
      "another function under the same name",
      event(owned).replace("{ defineRoute }", "{ other as defineRoute }"),
    ],
    ["a type import", event(owned).replace("import {", "import type {")],
    ["a wrapped route", `${KIT}export const POST = open(defineRoute({ ${owned} }));`],
    ["a cast", `${KIT}export const POST = defineRoute({ ${owned} }) as never;`],
    ["the definition in a variable", `${KIT}export const POST = defineRoute(definition);`],
    ["a spread in the definition", event(`${owned}, ...more`)],
    ["an access that is not a text", event(`${owned}, access: level`)],
    ["a shorthand access", event(`${owned}, access`)],
    ["a computed name", event(`${owned}, ["acc" + "ess"]: "public"`)],
    ["the access twice", event(`${owned}, access: "owner", access: "public"`)],
    ["a quoted access", event(`${owned}, "access": "public"`)],
    ["a variable that can change", event(owned).replace("const POST", "let POST")],
    ["a list of exports", `${KIT}const POST = defineRoute({ ${owned} });\nexport { POST };`],
    ["an export under another name", "const h = () => x;\nexport { h as POST };"],
    ["a re-export", 'export { POST } from "@/lib/handlers";'],
    ["an export of everything", `${event(owned)}\nexport * from "@/lib/handlers";`],
    ["a destructured export", "export const { GET, POST } = handlers;"],
    ["a default export", `${event(owned)}\nexport default handler;`],
    ["no handler at all", KIT],
    ["the path of another route", event('route: "/api/v1/settings", handler')],
    ["no path", event("handler")],
    ["a public access that is not on the list", event(`${owned}, access: "public"`)],
    ["a signature outside the webhook", event(`${owned}, access: "signature"`)],
    ["an unknown access", event(`${owned}, access: "everyone"`)],
  ])("fails with %s", (_case, source) => {
    expect(problemsOf(EVENTS, source)).not.toEqual([]);
  });

  test.each(["route.js", "route.jsx", "route.tsx"])("%s counts too", (name) => {
    expect(problemsOf(`app/x/${name}`, "export const GET = () => x;")).not.toEqual([]);
  });

  test.each([
    ["in a route group", "app/(hidden)/x/route.ts"],
    ["in a folder whose name has an escaped underscore", "app/%5Fx/route.ts"],
    ["in a slot", "app/@slot/x/route.ts"],
    ["in a folder with a dot", "app/.well-known/x/route.ts"],
    ["in an intercepted folder", "app/(.)x/route.ts"],
    ["in a folder with an underscore inside its name", "app/a_b/route.ts"],
    ["in a folder with an underscore at the end", "app/a_/x/route.ts"],
  ])("is found %s", (_case, path) => {
    expect(problemsOf(path, "export const GET = () => x;")).not.toEqual([]);
  });

  test("a public route may only read, except the webhook", () => {
    const path = "/api/v1/instance/deletion/{deletionId}";
    const file = "app/api/v1/instance/deletion/[deletionId]/route.ts";
    const source = (method: string) =>
      `${KIT}export const ${method} = defineRoute({ route: "${path}", access: "public", handler });`;

    expect(problemsOf(file, source("GET"))).toEqual([]);
    expect(problemsOf(file, source("DELETE"))).not.toEqual([]);
  });

  test("only the two routes of the sign-in may read their query without the check of the kit", () => {
    const source = (path: string, field: string) =>
      `${KIT}export const GET = defineRoute({ route: "${path}", access: "public", ${field}, handler });`;
    const refusal = "GET reads its query without a check, which only a listed route may";

    for (const field of ["rawQuery: true", '"rawQuery": true', "rawQuery", "rawQuery: isRaw"]) {
      for (const url of ["/auth/github/start", "/auth/github/callback"]) {
        expect(problemsOf(`app${url}/route.ts`, source(url, field))).toEqual([]);
      }
      // Neighbours of the two are not on the list. Not being public is a problem of its own.
      for (const url of ["/auth/github/other", "/auth/github", "/auth/github/start/other"]) {
        const file = `app${url}/route.ts`;
        expect(problemsOf(file, source(url, field))).toContain(`${file}: ${refusal}`);
      }
      // A public route that is not on the list.
      const health = "app/healthz/route.ts";
      expect(problemsOf(health, source("/healthz", field))).toEqual([`${health}: ${refusal}`]);
      expect(problemsOf(EVENTS, event(`${owned}, ${field}`))).toHaveLength(1);
    }
  });

  test("the webhook must check its signature", () => {
    const file = "app/api/webhooks/github/route.ts";
    const source = (access: string) =>
      `${KIT}export const POST = defineRoute({ route: "/api/webhooks/github", access: "${access}", handler });`;

    expect(problemsOf(file, source("signature"))).toEqual([]);
    expect(problemsOf(file, source("public"))).not.toEqual([]);
  });
});

describe("a page or layout", () => {
  const page = (body: string, head = GUARD) =>
    `${head}export default async function Page() { ${body} }`;

  test("a route without requireOwner fails", () => {
    expect(problemsOf(PAGE, page("return null;", ""))).not.toEqual([]);
    expect(problemsOf(PAGE, page("await requireOwnerPage(); return null;"))).toEqual([]);
  });

  test.each([
    ["the check only in a comment", page("// await requireOwnerPage();\nreturn null;")],
    ["the check without await", page("requireOwnerPage(); return null;")],
    [
      "the check after other work",
      page("const x = await load(); await requireOwnerPage(); return x;"),
    ],
    ["the check under a condition", page("if (x) await requireOwnerPage(); return null;")],
    [
      "the check in another function",
      `${GUARD}async function f() { await requireOwnerPage(); }\nexport default async function Page() { return null; }`,
    ],
    [
      "the check from elsewhere",
      page("await requireOwnerPage();", 'import { requireOwnerPage } from "./own";\n'),
    ],
    ["a cached page", page('"use cache"; await requireOwnerPage(); return null;')],
    [
      "work in a default value",
      `${GUARD}export default async function Page(x = load()) { await requireOwnerPage(); }`,
    ],
    ["a default export from elsewhere", 'export { default } from "@/features/x/ui/page";'],
    ["a default export that is a variable", `${GUARD}export default Page;`],
    ["a client page", '"use client";\nexport default function Page() { return null; }'],
    ["no default export", GUARD],
    [
      "metadata that is made without the check, because it could name a repository",
      `${page("await requireOwnerPage(); return null;")}\nexport async function generateMetadata() { return { title: await name() }; }`,
    ],
    [
      "metadata from a variable function",
      `${page("await requireOwnerPage(); return null;")}\nexport const generateMetadata = async () => ({});`,
    ],
    [
      "an unknown export",
      `${page("await requireOwnerPage(); return null;")}\nexport function getServerSideProps() {}`,
    ],
  ])("fails with %s", (_case, source) => {
    expect(problemsOf(PAGE, source)).not.toEqual([]);
  });

  const good = page("await requireOwnerPage(); return null;");

  // The first three are the pages of the security review. A production build gave their data away.
  test.each([
    [
      "metadata that is read when the page is loaded",
      `${good}\nasync function title() { return SECRET; }\nexport const metadata = { title: await title() };`,
    ],
    [
      "an inner function that hides the check",
      `${page("await requireOwnerPage(); return SECRET; async function requireOwnerPage() {}")}\nexport async function generateMetadata() { await requireOwnerPage(); return {}; }`,
    ],
    [
      "a default value inside a parameter",
      `${GUARD}export default async function Page({ d = read() }) { await requireOwnerPage(); return d; }`,
    ],
    [
      "a parameter that hides the check",
      `${GUARD}export default async function Page({ params: requireOwnerPage }) { await requireOwnerPage(); }`,
    ],
    [
      "a plain parameter that hides the check",
      `${GUARD}export default async function Page(requireOwnerPage) { await requireOwnerPage(); }`,
    ],
    [
      "a variable that hides the check",
      page("await requireOwnerPage(); return null; var { x: requireOwnerPage } = y;"),
    ],
    [
      "a variable of the whole file that hides the check",
      page("await requireOwnerPage();", "const requireOwnerPage = async () => {};\n"),
    ],
    [
      "the check under another name",
      page(
        "await check();",
        GUARD.replace("{ requireOwnerPage }", "{ requireOwnerPage as check }"),
      ),
    ],
    [
      "another function under the name of the check",
      page("await requireOwnerPage();", 'import { x as requireOwnerPage } from "@/lib/x";\n'),
    ],
    [
      "another function under its name beside the real one",
      page(
        "await check(); await requireOwnerPage();",
        `${GUARD.replace("{ requireOwnerPage }", "{ requireOwnerPage as check }")}import { x as requireOwnerPage } from "@/lib/x";\n`,
      ),
    ],
    [
      "a default value deep in a parameter",
      `${GUARD}export default async function Page({ a: { b: [c = read()] } }) { await requireOwnerPage(); return c; }`,
    ],
    [
      "a computed name in a parameter",
      `${GUARD}export default async function Page({ [read()]: d }) { await requireOwnerPage(); return d; }`,
    ],
    [
      "a default value in generateMetadata",
      `${good}\nexport async function generateMetadata({ d = read() }) { await requireOwnerPage(); return d; }`,
    ],
    ["metadata from a call", `${good}\nexport const metadata = read();`],
    ["metadata from a variable", `${good}\nexport const metadata = { title: name };`],
    ["metadata with a shorthand", `${good}\nexport const metadata = { title };`],
    ["metadata with a spread", `${good}\nexport const metadata = { ...more };`],
    ["metadata with a spread list", `${good}\nexport const metadata = { keywords: [...more] };`],
    ["metadata with a computed name", `${good}\nexport const metadata = { [read()]: "a" };`],
    ["metadata with a getter", `${good}\nexport const metadata = { get title() { return x; } };`],
    [
      "metadata with a text of parts",
      `${good}\nexport const metadata = { title: \`a ${"$"}{x}\` };`,
    ],
    ["metadata without a value", `${good}\nexport const metadata;`],
    ["a computed viewport", `${good}\nexport const viewport = { themeColor: color() };`],
    ["metadata that can change", `${good}\nexport let metadata = { title: "a" };`],
    [
      "metadata that changes later",
      `${good}\nexport const metadata = { title: "a" };\nmetadata.title = await title();`,
    ],
    [
      "metadata that another function changes",
      `${good}\nexport const metadata = { title: "a" };\nObject.assign(metadata, await read());`,
    ],
    ["a further export from elsewhere", `${good}\nexport * from "@/features/x/ui/page";`],
    ["a named export from elsewhere", `${good}\nexport { metadata } from "@/features/x/ui/page";`],
    ["a class as the page", `${good}\nexport class Other {}`],
  ])("fails with %s", (_case, source) => {
    expect(problemsOf(PAGE, source)).not.toEqual([]);
  });

  test("literal metadata of every kind, types and parameters without code are fine", () => {
    const source = `${GUARD}
export const metadata = { title: "a", robots: { index: false }, x: [1, -1, null, \`b\`], "y": true } satisfies Metadata;
export const viewport: Viewport = { width: "device-width" as const };
export const dynamic = "force-dynamic";
export type Props = { params: Promise<{ [key: string]: string }>; metadata: string };
export async function generateMetadata({ params }: Props) { await requireOwnerPage(); return { metadata: (await params).metadata }; }
export default async function Page({ params: { a, ...rest } }: Props) { await requireOwnerPage(); return a; }`;

    expect(problemsOf(PAGE, source)).toEqual([]);
  });

  test("fixed metadata, and metadata with the check, are fine", () => {
    expect(problemsOf(PAGE, `${good}\nexport const metadata = { title: "a" };`)).toEqual([]);
    expect(
      problemsOf(
        PAGE,
        `${good}\nexport async function generateMetadata() { await requireOwnerPage(); return {}; }`,
      ),
    ).toEqual([]);
  });

  test("the pages before sign-in are public by their address, and a deeper page is not", () => {
    const source = "export default function Page() { return null; }";

    expect(problemsOf("app/(public)/sign-in/page.tsx", source)).toEqual([]);
    expect(problemsOf("app/access-denied/page.tsx", source)).toEqual([]);
    expect(problemsOf("app/(public)/sign-in/help/page.tsx", source)).not.toEqual([]);
    expect(problemsOf("app/sign-in/[...rest]/page.tsx", source)).not.toEqual([]);
  });

  test.each(["layout", "template", "default"])("%s needs the check too", (name) => {
    expect(problemsOf(`app/(owner)/${name}.tsx`, page("return null;"))).not.toEqual([]);
    expect(problemsOf(`app/(owner)/${name}.tsx`, page("await requireOwnerPage();"))).toEqual([]);
  });

  test.each(["layout", "template", "default"])(
    "%s needs the check also at a public address, because only the page is on the public list",
    (name) => {
      for (const folder of ["app/(public)/sign-in", "app/access-denied"]) {
        expect(problemsOf(`${folder}/${name}.tsx`, page("return null;"))).not.toEqual([]);
      }
    },
  );

  test("the start page needs the check like every other page", () => {
    const file = "app/(owner)/page.tsx";

    expect(problemsOf(file, page("return null;", ""))).not.toEqual([]);
    expect(problemsOf(file, page("await requireOwnerPage(); return null;"))).toEqual([]);
  });
});

describe("the root layout", () => {
  const FILE = "app/layout.tsx";
  const layout = "export default function Layout({ children }) { return children; }";

  test("may show what is the same for everybody", () => {
    const source = `import type { Metadata } from "next";\nimport { CATALOGUE } from "@/i18n/catalogue";\nimport "./globals.css";\nexport const metadata: Metadata = { title: CATALOGUE.app.name };\n${layout}`;

    expect(problemsOf(FILE, source)).toEqual([]);
  });

  test.each([
    ["the database", `import { getWebDatabase } from "@/platform/db";\n${layout}`],
    ["a feature", `import { x } from "@/features/a/application/b";\n${layout}`],
    ["a way up", `import { x } from "@/components/../platform/db";\n${layout}`],
    ["an import inside the code", `const x = await import("@/platform/db");\n${layout}`],
    ["an import whose name is not known", `const x = await import(name);\n${layout}`],
    ["a request", `const x = await fetch("http://db.test");\n${layout}`],
    ["the environment", `const x = process.env.SECRET;\n${layout}`],
    ["the environment by another way", `const x = globalThis["process"].env;\n${layout}`],
    ["a re-export", `export { default } from "@/platform/db";`],
  ])("may not use %s", (_case, source) => {
    expect(problemsOf(FILE, source)).not.toEqual([]);
  });

  test("lends its imports to no other file", () => {
    const source = `import { CATALOGUE } from "@/i18n/catalogue";\n${layout}`;

    expect(problemsOf("app/error.tsx", source)).not.toEqual([]);
    expect(problemsOf("app/(owner)/layout.tsx", source)).not.toEqual([]);
  });
});

test.each([
  "app/(owner)/inbox/helper.ts",
  "app/api/_route/guards/helper.ts",
  "app/(public)/sign-in/page.tsx",
])("no import in %s goes up behind the alias", (path) => {
  for (const source of [
    'import { x } from "@/components/../platform/db";',
    'import "@/../secret";',
    'export { x } from "@/lib/..";',
    'const x = import("@/lib/a/../../platform/db");',
    'const x = require("@/lib/../platform/db");',
    'import x = require("@/lib/../platform/db");',
  ]) {
    expect(problemsOf(path, source)).not.toEqual([]);
  }
  expect(problemsOf(path, 'import { x } from "../x..y/z";')).toEqual([]);
});

describe("other files", () => {
  test.each(["loading", "error", "not-found", "global-error", "forbidden", "unauthorized"])(
    "%s shows no data, because it is rendered without the check",
    (name) => {
      const file = `app/(owner)/${name}.tsx`;
      const view = "export default function View() { return null; }";

      expect(problemsOf(file, `import { X } from "@/components/ui/x";\n${view}`)).toEqual([]);
      for (const source of [
        "@/platform/db",
        "@/features/a/application/b",
        "../data",
        "next/headers",
        "@/components/../platform/db",
        "@/lib/x/../../platform/db",
      ]) {
        expect(problemsOf(file, `import { x } from "${source}";\n${view}`)).not.toEqual([]);
      }
      expect(problemsOf(file, 'const x = import("@/platform/db");')).not.toEqual([]);
      expect(problemsOf(file, 'export { default } from "@/platform/db";')).not.toEqual([]);
      expect(problemsOf(file, 'import x = require("@/platform/db");')).not.toEqual([]);
      expect(problemsOf(file, `fetch("/x");\n${view}`)).not.toEqual([]);
      expect(problemsOf(file, `const x = process.env.SECRET;\n${view}`)).not.toEqual([]);
    },
  );

  test.each([
    "app/(owner)/favicon.ico",
    "app/(owner)/icon.svg",
    "app/robots.txt",
    "app/sitemap.ts",
    "app/x/sitemap.xml",
    "app/manifest.webmanifest",
    "app/icon.tsx",
    "app/icon1.png",
    "app/apps/[owner]/opengraph-image.tsx",
    "app/twitter-image.alt.txt",
  ])("the metadata route %s fails until somebody lists it", (path) => {
    expect(problemsOf(path)).not.toEqual([]);
  });

  test.each(["app/icon.svg", "app/favicon.ico"])(
    "the two icon files are listed as public: %s",
    (path) => {
      expect(existsSync(path)).toBe(true);
      expect(problemsOf(path)).toEqual([]);
    },
  );

  test("private folders, tests, styles and helpers answer nothing", () => {
    for (const path of [
      "app/api/_route/route.ts",
      "app/x/route.test.ts",
      "app/globals.css",
      "app/(owner)/providers.tsx",
    ]) {
      expect(problemsOf(path, "export const GET = () => x;")).toEqual([]);
    }
  });

  test.each(["app/x/route.mdx", "app/x/data.json", "app/x/page"])(
    "a kind of file that nobody knows fails: %s",
    (path) => {
      expect(problemsOf(path)).not.toEqual([]);
    },
  );
});

describe("server actions", () => {
  const file = (source: string): SourceFile => ({ path: "features/x/ui/x.tsx", source });

  test.each([
    ["a file", '"use server";\nexport async function f() {}'],
    ["a file with a comment first", "/* a */ 'use server'\nexport async function f() {}"],
    ["a file with another directive first", '"use strict";\n"use server";'],
    ["a function", 'const f = async () => { "use server"; await x(); };'],
    [
      "a function inside a component",
      'export function A() { async function f() { "use server"; } }',
    ],
    ["a method", 'const x = { async f() { "use server"; } };'],
  ])("%s is found", (_case, source) => {
    expect(isServerAction(file(source))).toBe(true);
    expect(inspectApp([{ path: "app/x/helper.ts", source }]).problems).not.toEqual([]);
  });

  test("a comment or a text that names it is none", () => {
    expect(isServerAction(file('// "use server"\nconst a = "use server"; f("use server");'))).toBe(
      false,
    );
  });
});

describe("reading the files", () => {
  let root: string;
  beforeEach(() => {
    root = mkdtempSync(join(tmpdir(), "devboard-inventory-"));
  });
  afterEach(() => rmSync(root, { recursive: true, force: true }));

  const write = (path: string, source = "export const GET = () => x;") => {
    mkdirSync(join(root, dirname(path)), { recursive: true });
    writeFileSync(join(root, path), source);
  };

  test("finds files in hidden and deep folders", () => {
    for (const path of ["app/.well-known/x/route.ts", "app/a/b/c/[d]/route.ts"]) write(path);

    const { problems } = inspectApp(readFiles(root, ["app"]));

    expect(problems.some((text) => text.includes(".well-known"))).toBe(true);
    expect(problems.some((text) => text.includes("[d]"))).toBe(true);
  });

  test.each([
    ["the old router", "pages/x.tsx"],
    ["another source folder", "src/app/x/route.ts"],
    ["the old name of the proxy", "middleware.ts"],
    ["a proxy that is no TypeScript file", "proxy.js"],
    ["a second configuration, which would replace ours", "next.config.mjs"],
    ["a public file", "public/robots.txt"],
    ["a public file in a folder", "public/.well-known/x.json"],
  ])("beside app/, it reports %s", (_case, path) => {
    write(path);

    expect(inspectRoot(root)).toEqual([expect.stringContaining(path.split("/")[0] ?? "")]);
  });

  test("beside app/, proxy.ts and our own configuration are known", () => {
    for (const path of ["proxy.ts", "proxy.test.ts", "next.config.ts", "lib/proxy.js"]) write(path);

    expect(inspectRoot(root)).toEqual([]);
  });

  test("a server action is found in every folder and kind of module, not in what tools made", () => {
    const paths = ["proxy.ts", "db/a.ts", "tools/b.mjs", "scripts/c.cjs", "new/deep/d.mts"];
    const others = ["node_modules/x/e.js", ".next/f.js", "coverage/g.js"];
    for (const path of [...paths, ...others]) write(path, '"use server";');

    const found = readSources(root).filter(isServerAction);

    expect(found.map(({ path }) => path).toSorted()).toEqual(paths.toSorted());
  });

  test.each(["app", "public"])("refuses a link in place of the folder %s", (name) => {
    write("elsewhere/route.ts");
    symlinkSync(join(root, "elsewhere"), join(root, name));

    expect(() => readFiles(root, [name])).toThrow(name);
    expect(() => readSources(root)).toThrow(name);
  });

  test("refuses a link, because Next.js would follow it", () => {
    write("elsewhere/route.ts");
    mkdirSync(join(root, "app"));
    symlinkSync(join(root, "elsewhere"), join(root, "app", "linked"));

    expect(() => readFiles(root, ["app"])).toThrow("app/linked");
  });
});

function stubSettings(): void {
  const settings = {
    DEVBOARD_ENV: "test",
    APP_URL: "http://localhost:3000",
    DATABASE_URL: "postgres://user@db.test/devboard",
    OWNER_GITHUB_ID: "1",
    GITHUB_APP_ID: "1",
    GITHUB_APP_SLUG: "devboard-test",
    GITHUB_CLIENT_ID: "fake",
    GITHUB_CLIENT_SECRET: "fake",
    TRUSTED_PROXY_HOPS: "1",
  };
  for (const [name, value] of Object.entries(settings)) vi.stubEnv(name, value);
}

let clients = 0;

/** A request from our own origin without a session, and from a client that has no rate limit yet. */
function call(route: Route | undefined, method: string, headers: Record<string, string> = {}) {
  if (!route) throw new Error("The route is missing");
  clients += 1;
  const request = new Request("http://localhost:3000/", {
    method,
    headers: {
      "X-Forwarded-For": `198.51.100.${clients}`,
      "Sec-Fetch-Site": "same-origin",
      ...headers,
    },
  });
  return route(request, { params: Promise.resolve({}) });
}

describe("the real guards", () => {
  const CONNECTION = "/api/v1/github-connection";
  const CHECKS = "/api/v1/github-connection/checks";
  const handler = vi.fn(() => noContent());

  beforeEach(() => {
    stubSettings();
    handler.mockClear();
    vi.spyOn(logger, "child").mockReturnValue(logger);
    vi.spyOn(logger, "info").mockImplementation(() => {});
  });

  test("a route made with defineRoute answers 401 without a session", async () => {
    const read = await call(defineRoute({ route: CONNECTION, handler }), "GET");
    const changed = await call(defineRoute({ route: CHECKS, handler }), "POST");

    await expectContractResponse(read, { method: "GET", path: CONNECTION, status: 401 });
    await expectContractResponse(changed, { method: "POST", path: CHECKS, status: 401 });
    expect(handler).not.toHaveBeenCalled();
  });

  test.each([
    ["cross_site", { "Sec-Fetch-Site": "cross-site" }],
    ["cross_site", { "Sec-Fetch-Site": "", Origin: "https://marker.example" }],
  ])("a CSRF refusal records one security event: %s", async (reason, headers) => {
    const audit = vi.spyOn(logger, "audit").mockImplementation(() => {});
    const requestId = "0b9b8f0e-4c1f-4c35-9d3e-8f6f3f3f1a11";
    const route = defineRoute({ route: CHECKS, access: "public", handler });

    const answer = await call(route, "POST", { ...headers, "X-Request-Id": requestId });

    await expectContractResponse(answer, { method: "POST", path: CHECKS, status: 403 });
    expect(audit.mock.calls).toEqual([
      [
        "security event",
        { action: "csrf_refusal", requestId, actor: "unverified", result: "refused", reason },
      ],
    ]);
    expect(handler).not.toHaveBeenCalled();
  });

  test("a request without both headers records missing_headers", async () => {
    const audit = vi.spyOn(logger, "audit").mockImplementation(() => {});
    const route = defineRoute({ route: CHECKS, access: "public", handler });
    const request = new Request("http://localhost:3000/", { method: "POST" });

    expect((await route(request, { params: Promise.resolve({}) })).status).toBe(403);
    expect(audit).toHaveBeenCalledOnce();
    expect(audit.mock.calls[0]?.[1]).toMatchObject({ reason: "missing_headers" });
  });
});
