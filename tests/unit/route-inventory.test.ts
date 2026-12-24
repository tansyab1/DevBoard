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
  isServerAction,
  PUBLIC_ROUTES,
  readFiles,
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
    const folders = ["app", "components", "features", "hooks", "i18n", "lib", "platform", "worker"];
    const files = readFiles(
      ROOT,
      folders.filter((folder) => existsSync(join(ROOT, folder))),
    );

    expect(files.length).toBeGreaterThan(50);
    expect(files.filter(isServerAction).map(({ path }) => path)).toEqual([]);
  });

  test("nothing else answers requests: no other routers, extensions or rewrites", () => {
    for (const folder of ["pages", "src"]) expect(existsSync(join(ROOT, folder))).toBe(false);
    expect(readFileSync(join(ROOT, "next.config.ts"), "utf8")).not.toMatch(
      /pageExtensions|rewrites/,
    );
  });

  test("every handler has the access that its file declares, and an owner's one answers 401", async () => {
    stubSettings();
    const handlers = entries.flatMap(({ file, methods }) =>
      Object.entries(methods).map(([method, access]) => ({ file, method, access })),
    );
    expect(handlers.length).toBeGreaterThanOrEqual(2);
    for (const { file, method, access } of handlers) {
      const routes = (await import(join(ROOT, file))) as Record<string, Route>;
      expect(routes[method]?.access).toBe(access);
      if (access === "owner") expect((await call(routes[method], method)).status).toBe(401);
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

  test("fixed metadata, and metadata with the check, are fine", () => {
    const good = page("await requireOwnerPage(); return null;");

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

  test("the start page may wait for its check only as long as it uses nothing", () => {
    const file = "app/(owner)/page.tsx";

    expect(problemsOf(file, page("return null;", ""))).toEqual([]);
    expect(problemsOf(file, page("return null;", 'import { x } from "@/lib/x";\n'))).not.toEqual(
      [],
    );
    expect(problemsOf(file, page('return (await import("@/lib/x")).x;', ""))).not.toEqual([]);
    expect(problemsOf(file, page("return process.env.X;", ""))).not.toEqual([]);
  });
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
      ]) {
        expect(problemsOf(file, `import { x } from "${source}";\n${view}`)).not.toEqual([]);
      }
      expect(problemsOf(file, 'const x = import("@/platform/db");')).not.toEqual([]);
      expect(problemsOf(file, 'export { default } from "@/platform/db";')).not.toEqual([]);
    },
  );

  test.each([
    "app/favicon.ico",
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

  const write = (path: string) => {
    mkdirSync(join(root, dirname(path)), { recursive: true });
    writeFileSync(join(root, path), "export const GET = () => x;");
  };

  test("finds files in hidden and deep folders", () => {
    for (const path of ["app/.well-known/x/route.ts", "app/a/b/c/[d]/route.ts"]) write(path);

    const { problems } = inspectApp(readFiles(root, ["app"]));

    expect(problems.some((text) => text.includes(".well-known"))).toBe(true);
    expect(problems.some((text) => text.includes("[d]"))).toBe(true);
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
