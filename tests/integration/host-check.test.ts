import { chromium, type Browser } from "@playwright/test";
import { execFileSync, spawn, type ChildProcess } from "node:child_process";
import { once } from "node:events";
import {
  cpSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  renameSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { request as httpRequest, type IncomingMessage } from "node:http";
import { createServer as createTlsServer } from "node:https";
import { createRequire } from "node:module";
import type { AddressInfo } from "node:net";
import { dirname, join, resolve } from "node:path";
import { setTimeout as sleep } from "node:timers/promises";
import { afterAll, beforeAll, describe, expect, onTestFinished, test } from "vitest";
import { sessionCookie } from "@/features/auth/domain/session";
import { createSession } from "@/features/auth/infrastructure/sessions";
import { signInWithLock } from "@/platform/db/instance-lock";
import { BODY_LIMIT } from "@/platform/http/body";
import { securityHeaders } from "@/platform/http/security-headers";
import { BROWSERS_START_MS, startBrowsers, type Browsers } from "../e2e/support/browsers";
import { startOutsideProxy, watchPolicy } from "../e2e/support/watch";
import { watchOutput } from "../helpers/child-output";
import { setupPostgres } from "./support/postgres";
import { newClient, OWNER, OWNER_ID } from "./support/web";

/**
 * Builds the app for production with `proxy.ts`, `next.config.ts` and all pages, and a few routes of this
 * test beside them. The copy lives inside the repository, because it uses its packages.
 */
const ROOT = resolve(import.meta.dirname, "../..");
const NEXT = createRequire(import.meta.url).resolve("next/dist/bin/next");
const SOURCES = ["app", "components", "db", "features", "hooks", "i18n", "lib", "messages"];
const FILES = ["platform", "instrumentation.ts", "package.json", "postcss.config.mjs", "proxy.ts"];

const APP_URL = "https://devboard.example";
const OWN = { Host: "devboard.example" };
const FOREIGN = { Host: "evil.test" };
const WEBHOOK = "/api/webhooks/github";
const PROBE = "/api/v1/probe";
const SIGNED = { "X-Hub-Signature-256": "good", "Content-Type": "application/json" };
/** What a handler of this test prints, so that a test sees whether one ran. */
const HANDLED = "probe handler ran";
const PREFETCHES: readonly Record<string, string>[] = [
  { RSC: "1" },
  { RSC: "1", "Next-Router-Prefetch": "1" },
  { Purpose: "prefetch" },
];
const KB = 1_024;
const MB = KB * KB;

const ROUTES: Record<string, string> = {
  // T-102 builds the real one with the same access.
  "api/webhooks/github/route.ts": `
    import { defineRoute } from "@/app/api/_route/define-route";
    export const POST = defineRoute({
      route: "${WEBHOOK}",
      access: "signature",
      signatureHeader: "X-Hub-Signature-256",
      isConfigured: () => true,
      verifySignature: ({ signature }) => signature === "good",
      handler: ({ log }) => {
        log.info("${HANDLED}");
        return new Response(null, { status: 202 });
      },
    });`,
  "api/v1/probe/route.ts": `
    import { z } from "zod";
    import { defineRoute } from "@/app/api/_route/define-route";
    /** For the owner. */
    export const GET = defineRoute({
      route: "/api/v1/usage-events",
      handler: () => Response.json({}),
    });
    export const POST = defineRoute({
      route: "/api/v1/usage-events",
      access: "public",
      body: z.looseObject({}),
      handler: ({ log }) => {
        log.info("${HANDLED}");
        return new Response(null, { status: 204 });
      },
    });`,
  // What the process keeps, without what it has already given up.
  "api/v1/memory/route.ts": `
    export async function GET() {
      // Buffers are given back a little after the first call has found that nobody uses them.
      for (let run = 0; run < 5; run += 1) {
        globalThis.gc();
        await new Promise((done) => setTimeout(done, 50));
      }
      const { heapUsed, external } = process.memoryUsage();
      return Response.json(heapUsed + external);
    }`,
  "probe/fails/page.tsx": `
    export default function Page(): never { throw new Error("marker"); }`,
  "probe/injected/page.tsx": `
    export default function Page() {
      const html = "<script>globalThis.wasInjected = true</script>";
      return <h1 dangerouslySetInnerHTML={{ __html: html }} />;
    }`,
};

/** Around the real root layout, which cannot fail on request. */
const FAILING_LAYOUT = `
  import { headers } from "next/headers";
  import RealLayout, { metadata } from "./real-layout";
  export { metadata };
  export default async function Layout({ children }) {
    if ((await headers()).has("x-fail-layout")) throw new Error("marker");
    return <RealLayout>{children}</RealLayout>;
  }`;

const ENV = {
  PATH: process.env.PATH,
  NODE_ENV: "production",
  NEXT_TELEMETRY_DISABLED: "1",
  DEVBOARD_ENV: "production",
  APP_URL,
  DATABASE_URL: "postgres://runtime:fake@127.0.0.1:1/devboard?sslmode=verify-full",
  OWNER_GITHUB_ID: String(OWNER_ID),
  GITHUB_APP_ID: "2000002",
  GITHUB_APP_SLUG: "octo-app",
  GITHUB_CLIENT_ID: "Iv1.octo",
  GITHUB_CLIENT_SECRET: "fake",
  TRUSTED_PROXY_HOPS: "1",
} as const;

const children: ChildProcess[] = [];
let folder: string;

function makeApp(): void {
  mkdirSync(join(ROOT, "dist"), { recursive: true });
  folder = mkdtempSync(join(ROOT, "dist/host-check-"));
  const write = (path: string, content: string) => {
    mkdirSync(dirname(join(folder, path)), { recursive: true });
    writeFileSync(join(folder, path), content);
  };
  const isSource = (path: string) => !/\.test\.tsx?$/.test(path);
  for (const name of [...SOURCES, ...FILES]) {
    cpSync(join(ROOT, name), join(folder, name), { recursive: true, filter: isSource });
  }
  cpSync(join(ROOT, "next.config.ts"), join(folder, "own.config.ts"));
  write(
    "next.config.ts",
    `import own from "./own.config.ts";
     export default {
       ...own,
       typescript: { ignoreBuildErrors: true },
       turbopack: { ...own.turbopack, root: ${JSON.stringify(ROOT)} },
     };`,
  );
  write(
    "tsconfig.json",
    JSON.stringify({ compilerOptions: { jsx: "react-jsx", paths: { "@/*": ["./*"] } } }),
  );
  symlinkSync(join(ROOT, "node_modules"), join(folder, "node_modules"));
  renameSync(join(folder, "app/layout.tsx"), join(folder, "app/real-layout.tsx"));
  write("app/layout.tsx", FAILING_LAYOUT);
  for (const [path, content] of Object.entries(ROUTES)) write(`app/${path}`, content);
}

function next(args: string[], env: NodeJS.ProcessEnv, nodeOptions: string[] = []) {
  const child = spawn(process.execPath, [...nodeOptions, NEXT, ...args], { cwd: folder, env });
  children.push(child);
  return { child, ...watchOutput(child) };
}

async function start(env: NodeJS.ProcessEnv = ENV, nodeOptions: string[] = []) {
  const web = next(["start", "-H", "127.0.0.1", "-p", "0"], env, nodeOptions);
  const port = await web.until((text) => /http:\/\/127\.0\.0\.1:(\d+)/.exec(text)?.[1]);
  return { ...web, port: Number(port) };
}
type Web = Awaited<ReturnType<typeof start>>;

interface Question {
  readonly method?: string;
  /** Sent as it is: a path, or a full address. */
  readonly path: string;
  readonly headers?: Record<string, string>;
  /** The parts of the body. Without them there is none. */
  readonly body?: readonly Uint8Array[];
}

interface Answer {
  readonly status: number;
  readonly text: string;
  readonly headers: IncomingMessage["headers"];
  /** Every name as often as it was sent, in lower case. */
  readonly names: readonly string[];
}

/** A request that `fetch()` would not send: any `Host`, any path, and `TRACE`. */
function openRequest(web: Web, { method = "GET", path, headers = OWN }: Question) {
  return httpRequest({
    host: "127.0.0.1",
    port: web.port,
    method,
    path,
    headers: { ...newClient(), ...headers },
    agent: false,
  });
}

async function readAnswer(answer: IncomingMessage): Promise<Answer> {
  const chunks: Buffer[] = [];
  for await (const chunk of answer) chunks.push(chunk as Buffer);
  return {
    status: answer.statusCode ?? 0,
    text: Buffer.concat(chunks).toString(),
    headers: answer.headers,
    names: answer.rawHeaders.filter((_, index) => index % 2 === 0).map((n) => n.toLowerCase()),
  };
}

async function ask(web: Web, question: Question): Promise<Answer> {
  const request = openRequest(web, question);
  const answered = once(request, "response") as Promise<[IncomingMessage]>;
  for (const part of question.body ?? []) request.write(part);
  request.end();
  const [answer] = await answered;
  // The server may close the connection while the rest of a body is still on its way.
  request.on("error", () => {});
  return readAnswer(answer);
}

const nonceOf = ({ headers }: Answer) =>
  /'nonce-([^']+)'/.exec(String(headers["content-security-policy"]))?.[1] ?? "none";

function expectSecurityHeaders(answer: Answer, appUrl = APP_URL): void {
  for (const [name, value] of securityHeaders(appUrl, nonceOf(answer))) {
    expect(answer.headers[name.toLowerCase()], name).toBe(value);
  }
}

const handledCount = (web: Web) => web.output().split(HANDLED).length - 1;
const jsonOf = (bytes: number) => Buffer.from(JSON.stringify({ a: "x".repeat(bytes - 8) }));

let web: Web;
let staticFile: string;

beforeAll(async () => {
  makeApp();
  const { exited, output } = next(["build"], ENV);
  expect(await exited, output()).toBe(0);
  web = await start();
  const { text } = await ask(web, { path: "/sign-in" });
  staticFile = /\/_next\/static\/[^"]+\.js/.exec(text)?.[0] ?? "";
  expect(staticFile).not.toBe("");
});

afterAll(() => {
  for (const child of children) if (child.exitCode === null) child.kill("SIGKILL");
  if (folder) rmSync(folder, { recursive: true, force: true });
});

describe("the headers of a page", () => {
  test("a page has every header, a new nonce on each of its scripts, and is not stored", async () => {
    const answers = [
      await ask(web, { path: "/sign-in" }),
      await ask(web, { path: "/sign-in" }),
      await ask(web, { path: "/unknown" }),
      await ask(web, { path: "/probe/fails" }),
    ];

    expect(answers.map(({ status }) => status)).toEqual([200, 200, 404, 500]);
    expect(new Set(answers.map(nonceOf)).size).toBe(4);
    for (const answer of answers) {
      expectSecurityHeaders(answer);
      expect(answer.headers["cache-control"]).toMatch(/private.*no-store/);
      const scripts = answer.text.match(/<script\b[^>]*>/g) ?? [];
      expect(scripts.length).toBeGreaterThan(2);
      for (const script of scripts) expect(script).toContain(`nonce="${nonceOf(answer)}"`);
    }
  });

  test("a client cannot choose the nonce", async () => {
    const attack = "script-src 'nonce-attacker'";

    for (const path of ["/sign-in", "/unknown", "/probe/fails"]) {
      const answer = await ask(web, {
        path,
        headers: {
          ...OWN,
          "X-Nonce": "attacker",
          "Content-Security-Policy": attack,
          "Content-Security-Policy-Report-Only": attack,
        },
      });

      expect(nonceOf(answer)).not.toBe("none");
      expect(answer.text).toContain(`nonce="${nonceOf(answer)}"`);
      expect(JSON.stringify(answer)).not.toContain("attacker");
    }
  });

  test("the error page that was made at build time cannot be opened, and is never stored", async () => {
    const buildId = readFileSync(join(folder, ".next/BUILD_ID"), "utf8").trim();
    const paths = [
      "/_global-error",
      "/_global-error?x=1",
      "/_global-error/",
      "/./_global-error",
      "/x/../_global-error/",
      "/_global%2Derror",
      "/%5Fglobal-error",
      "/_GLOBAL-ERROR",
      "/_global-error.html",
      "/_global-error.rsc",
      `/_next/data/${buildId}/_global-error.json`,
      `/_next/data/${buildId}/_global-error`,
    ];
    for (const path of paths) {
      const answer = await ask(web, { path });
      expect(answer.status, path).toBe(404);
      expect(answer.headers["cache-control"], path).toMatch(/^private,.*no-store/);
      // Next.js answers the last one before proxy.ts.
      if (path !== paths.at(-1)) expectSecurityHeaders(answer);
    }
    for (const more of PREFETCHES) {
      const answer = await ask(web, { path: "/_global-error", headers: { ...OWN, ...more } });
      expect(answer.status).toBe(404);
    }
    expect((await ask(web, { path: "/_global-error", headers: FOREIGN })).status).toBe(421);
  });

  test("a path that nobody can decode is not found, also where a page has parameters", async () => {
    for (const path of ["/apps/octo-labs/%", "/apps/%E0%A4%A/x", "/api/v1/apps/%zz", "/%"]) {
      const answer = await ask(web, { path });
      expect(answer.status, path).toBe(404);
      expectSecurityHeaders(answer);
    }
  });

  test("an error in the root layout still gives an error page, which is not stored", async () => {
    const headers = { ...OWN, "X-Fail-Layout": "1" };
    const answer = await ask(web, { path: "/sign-in", headers });

    expect(answer.status).toBe(500);
    expectSecurityHeaders(answer);
    expect(answer.headers["cache-control"]).toMatch(/^private,.*no-store/);
    expect(answer.text).not.toContain("marker");
  });

  test("no header is sent twice", async () => {
    const questions: Question[] = [
      { path: "/sign-in" },
      { path: "/unknown" },
      { path: "/healthz" },
      { path: "/sign-in", headers: FOREIGN },
      { path: PROBE, method: "POST", headers: { ...OWN, Origin: APP_URL }, body: [jsonOf(20)] },
      { path: staticFile },
      // Both proxy.ts and the kit answer the first one, and only the kit the others.
      { path: WEBHOOK, method: "POST", body: [jsonOf(20)] },
      { path: WEBHOOK, method: "POST", headers: { ...OWN, ...SIGNED }, body: [jsonOf(20)] },
      { path: WEBHOOK, method: "POST", headers: { ...FOREIGN, ...SIGNED }, body: [jsonOf(20)] },
    ];

    for (const question of questions) {
      const answer = await ask(web, question);
      expectSecurityHeaders(answer);
      const repeated = answer.names.filter((name, index) => answer.names.indexOf(name) !== index);
      expect(repeated, `${question.method ?? "GET"} ${question.path}`).toEqual([]);
    }
  });
});

describe("the Host check", () => {
  test("foreign Host gives 421", async () => {
    const paths = ["/", "/sign-in", "/sign-in/", "/unknown", "/api/v1/session", staticFile];
    for (const path of [...paths, "/_next/image?url=%2Fx.png&w=64&q=75", "/healthz/", "/%"]) {
      const answer = await ask(web, { path, headers: FOREIGN });

      expect(answer, path).toMatchObject({ status: 421, text: "" });
      expectSecurityHeaders(answer);
    }
    for (const Host of ["", "localhost", "devboard.example:80", "devboard.example.evil.test"]) {
      const headers = { Host, "X-Forwarded-Host": OWN.Host, Forwarded: `host=${OWN.Host}` };
      expect((await ask(web, { path: "/sign-in", headers })).status, Host).toBe(421);
    }
    // A matcher in the examples of Next.js leaves these out.
    for (const more of PREFETCHES) {
      const answer = await ask(web, { path: "/sign-in", headers: { ...FOREIGN, ...more } });
      expect(answer.status, JSON.stringify(more)).toBe(421);
    }
    for (const method of ["HEAD", "OPTIONS", "POST", "DELETE"]) {
      const answer = await ask(web, { method, path: "/sign-in", headers: FOREIGN });
      expect(answer.status, method).toBe(421);
    }
  });

  test("port and upper case are normalised", async () => {
    for (const Host of ["DEVBOARD.example:443", "devboard.example:443", "DevBoard.Example"]) {
      expect((await ask(web, { path: "/sign-in", headers: { Host } })).status, Host).toBe(200);
    }
  });

  test("/healthz and /readyz are exempt", async () => {
    const headers = { Host: `127.0.0.1:${web.port}` };

    const health = await ask(web, { path: "/healthz", headers });
    const readiness = await ask(web, { path: "/readyz", headers });

    expect(health).toMatchObject({ status: 200, text: '{"status":"ok"}' });
    // This server has no database.
    expect(readiness).toMatchObject({ status: 503, text: '{"status":"unavailable"}' });
    expectSecurityHeaders(health);
    expectSecurityHeaders(readiness);
  });

  test("TRACE is refused", async () => {
    for (const host of [OWN, FOREIGN]) {
      const headers = { ...host, Cookie: "marker-cookie=1", "X-Marker": "marker-header" };
      const answer = await ask(web, { method: "TRACE", path: "/sign-in", headers });

      expect(answer.status).toBeGreaterThanOrEqual(400);
      expect(JSON.stringify(answer)).not.toContain("marker");
    }
  });

  test("the image optimiser is off, because it would ask the server without a Host", async () => {
    expect((await ask(web, { path: "/_next/image?url=%2Fx.png&w=64&q=75" })).status).toBe(404);
  });

  test("what Next.js answers before proxy.ts holds no data and leads to no other host", async () => {
    const buildId = readFileSync(join(folder, ".next/BUILD_ID"), "utf8").trim();
    const early = [
      "//sign-in",
      "/a//b",
      "http://evil.test/sign-in",
      "//evil.test/",
      "/\\evil.test/",
    ];

    for (const path of early) {
      const { status, headers, text } = await ask(web, { path, headers: FOREIGN });
      expect(status, path).toBe(308);
      const target = new URL(headers.location ?? "", "http://same.test");
      // A full address leads to the host that the client itself has named.
      expect(["same.test", path.startsWith("http:") && "evil.test"]).toContain(target.host);
      expect(text).toBe(headers.location);
    }
    const data = await ask(web, { path: `/_next/data/${buildId}/sign-in`, headers: FOREIGN });
    expect([404, 421]).toContain(data.status);
    expect(data.text).not.toContain("Sign in with GitHub");
  });
});

describe("a signed delivery", () => {
  test("a signed delivery with a foreign Host gets 421 from the kit, with all security headers", async () => {
    const before = handledCount(web);
    const request = openRequest(web, {
      method: "POST",
      path: WEBHOOK,
      headers: { ...FOREIGN, ...SIGNED, "Content-Length": String(MB) },
    });
    request.on("error", () => {});
    // One byte of the megabyte. With proxy.ts in front no answer could come before the last one.
    request.write("{");

    const [response] = (await once(request, "response")) as [IncomingMessage];
    const answer = await readAnswer(response);
    request.destroy();

    expect(answer.status).toBe(421);
    expect(JSON.parse(answer.text)).toMatchObject({ code: "wrong_host" });
    expectSecurityHeaders(answer);
    expect(answer.headers["cache-control"]).toBe("private, no-store");
    expect(handledCount(web)).toBe(before);
  });

  test("reaches the handler with the own Host, also with 4 MB", async () => {
    const before = handledCount(web);
    const headers = { ...OWN, ...SIGNED };

    const answer = await ask(web, {
      method: "POST",
      path: WEBHOOK,
      headers,
      body: [jsonOf(4 * MB)],
    });

    expect(answer.status).toBe(202);
    expectSecurityHeaders(answer);
    await expect.poll(() => handledCount(web)).toBe(before + 1);
  });

  test("over 5 MB gives 413, and reading stops at the limit", async () => {
    const before = handledCount(web);
    const headers = { ...OWN, ...SIGNED, "Transfer-Encoding": "chunked" };
    const request = openRequest(web, { method: "POST", path: WEBHOOK, headers });
    request.on("error", () => {});
    // It is never ended, so the answer cannot have waited for the end.
    for (let sent = 0; sent < 6; sent += 1) request.write(Buffer.alloc(MB, " "));

    const [response] = (await once(request, "response")) as [IncomingMessage];
    const answer = await readAnswer(response);
    request.destroy();

    expect(answer.status).toBe(413);
    expect(JSON.parse(answer.text)).toMatchObject({ code: "payload_too_large" });
    expectSecurityHeaders(answer);
    expect(handledCount(web)).toBe(before);
  });

  test("every other spelling of the webhook address gets 421 or an answer of Next.js without data", async () => {
    const buildId = readFileSync(join(folder, ".next/BUILD_ID"), "utf8").trim();
    const refused = [
      WEBHOOK,
      `${WEBHOOK}?x=1`,
      "/API/webhooks/github",
      "/api/webhooks/GitHub",
      `${WEBHOOK}/`,
      "/api/webhooks/%67ithub",
      "/api/webhooks%2Fgithub",
      "/api/webhooks/%2567ithub",
      `${WEBHOOK}%20`,
      `${WEBHOOK}%0A`,
      `${WEBHOOK}%00`,
      `${WEBHOOK};a`,
      `${WEBHOOK}.json`,
      `${WEBHOOK}.rsc`,
      "/./api/webhooks/github",
      "/x/../api/webhooks/github",
      `/_next/data/${buildId}${WEBHOOK}.json`,
    ];
    const early = [
      "//api/webhooks/github",
      "/api//webhooks/github",
      "/api\\webhooks/github",
      `http://evil.test${WEBHOOK}`,
      `/_next/data/${buildId}${WEBHOOK}`,
    ];
    const before = handledCount(web);
    const headers = { ...FOREIGN, ...SIGNED };
    const deliver = (path: string, more = {}) =>
      ask(web, { method: "POST", path, headers: { ...headers, ...more }, body: [jsonOf(20)] });

    for (const path of refused) {
      const answer = await deliver(path);
      expect(answer.status, path).toBe(421);
      expectSecurityHeaders(answer);
    }
    for (const path of early) {
      const answer = await deliver(path);
      expect([308, 404], path).toContain(answer.status);
      expect(answer.text).not.toContain("wrong_host");
    }
    for (const name of ["RSC", "Next-Router-Prefetch", "x-nextjs-data", "Next-Action"]) {
      expect([307, 404, 421], name).toContain((await deliver(WEBHOOK, { [name]: "1" })).status);
    }
    for (const name of ["x-middleware-subrequest", "x-middleware-next", "x-invoke-path"]) {
      expect((await deliver(WEBHOOK, { [name]: "proxy" })).status, name).toBe(421);
    }
    for (const method of ["GET", "HEAD", "PUT", "OPTIONS"]) {
      const { Host } = FOREIGN;
      const unsigned = await ask(web, { method, path: WEBHOOK, headers: { Host } });
      expect(unsigned.status, method).toBe(421);
      const signed = await ask(web, { method, path: WEBHOOK, headers });
      expect([204, 400, 405, 421], method).toContain(signed.status);
      expect(signed.text).toBe("");
    }
    expect(handledCount(web)).toBe(before);
  });
});

describe("bodies behind proxy.ts", () => {
  const post = (body: readonly Uint8Array[]) =>
    ask(web, {
      method: "POST",
      path: PROBE,
      headers: { ...OWN, Origin: APP_URL, "Content-Type": "application/json" },
      body,
    });
  const inParts = (body: Uint8Array, size: number) =>
    Array.from({ length: Math.ceil(body.length / size) }, (_, index) =>
      body.subarray(index * size, (index + 1) * size),
    );

  test("a body over 64 KB gives 413 behind proxy.ts, also in small pieces", async () => {
    const before = handledCount(web);

    for (const size of [BODY_LIMIT + 1, 100_000, 2 * BODY_LIMIT, 2 * BODY_LIMIT + 1, 3 * MB]) {
      for (const part of [size, 16 * KB, 1_000]) {
        const answer = await post(inParts(jsonOf(size), part));
        expect(answer.status, `${size} bytes in parts of ${part}`).toBe(413);
        expect(JSON.parse(answer.text)).toMatchObject({ code: "payload_too_large" });
      }
    }
    expect(handledCount(web)).toBe(before);

    expect((await post([jsonOf(BODY_LIMIT)])).status).toBe(204);
  });

  test("unfinished bodies on an unknown path do not raise the memory by more than their limit", async () => {
    const REQUESTS = 60;
    const PART = Buffer.alloc(100 * KB);
    /** For each: 128 KB of the body, and as much for its connection. Without the limit it is 4.9 MB. */
    const MOST_KB = 2 * 128;
    const own = await start(ENV, ["--expose-gc"]);
    const keptBytes = async () => Number((await ask(own, { path: "/api/v1/memory" })).text);
    // The first requests load code, which stays.
    for (let i = 0; i < 20; i += 1) await ask(own, { path: "/unknown" });
    const atRest = await keptBytes();

    // Without a session, and with the right host or a foreign one.
    const targets = [
      { path: "/unknown", headers: OWN },
      { path: "/sign-in", headers: FOREIGN },
      { path: PROBE, headers: OWN },
    ];
    const open = Array.from({ length: REQUESTS }, (_, index) => {
      const { path, headers: host } = targets[index % targets.length] ?? {
        path: "/",
        headers: OWN,
      };
      const headers = { ...host, "Content-Length": String(5 * MB) };
      const request = openRequest(own, { method: "POST", path, headers });
      request.on("error", () => {});
      return request;
    });
    onTestFinished(() => open.forEach((request) => request.destroy()));
    for (let sent = 0; sent < 49; sent += 1) {
      // Ends when the system has taken the part, so the server has read all but the last ones.
      await Promise.all(open.map((request) => new Promise((done) => request.write(PART, done))));
    }
    // Until the server has read those too.
    await sleep(1_000);
    const keptKb = ((await keptBytes()) - atRest) / REQUESTS / KB;

    expect(open.every((request) => !request.destroyed)).toBe(true);
    expect(keptKb).toBeLessThan(MOST_KB);
  });
});

describe("in a browser", () => {
  const postgres = setupPostgres();
  let browsers: Browsers | undefined;
  let outside: Awaited<ReturnType<typeof startOutsideProxy>> | undefined;
  let browser: Browser | undefined;

  // A container of this file alone, so other files can run beside it. A browser on this machine would lose
  // its connections whenever one of them starts a container.
  beforeAll(async () => {
    browsers = await startBrowsers();
    outside = await startOutsideProxy(browsers.proxySocket);
    browser = await chromium.connect(browsers.endpoint);
  }, BROWSERS_START_MS);
  afterAll(async () => {
    await browser?.close();
    await outside?.close();
    await browsers?.stop();
  });

  /** Stands for the reference proxy: TLS, and the request as it is. */
  async function startFront() {
    const [key, cert] = [join(folder, "front.key"), join(folder, "front.crt")];
    const command = `req -x509 -newkey ec -pkeyopt ec_paramgen_curve:prime256v1 -nodes -days 2 -subj /CN=localhost -keyout ${key} -out ${cert}`;
    execFileSync("openssl", command.split(" "), { stdio: "ignore" });
    let port = 0;
    const server = createTlsServer(
      { key: readFileSync(key), cert: readFileSync(cert) },
      ({ method, url, headers }, response) => {
        const passed = httpRequest({ host: "127.0.0.1", port, method, path: url, headers });
        passed.on("response", (answer) => {
          response.writeHead(answer.statusCode ?? 502, answer.rawHeaders);
          answer.pipe(response);
        });
        passed.on("error", () => response.destroy());
        passed.end();
      },
    );
    await once(server.listen(0, "127.0.0.1"), "listening");
    onTestFinished(() => {
      server.close();
      server.closeAllConnections();
    });
    return {
      appUrl: `https://localhost:${(server.address() as AddressInfo).port}`,
      leadTo: (to: number) => (port = to),
    };
  }

  /** The real pages with a database, and a browser with the session of the owner and a dark desktop. */
  async function openOwnerBrowser() {
    const { appUrl, leadTo } = await startFront();
    const database = await postgres.createDatabase();
    const own = await start({
      ...ENV,
      DEVBOARD_ENV: "test",
      APP_URL: appUrl,
      DATABASE_URL: database.appUrl,
    });
    leadTo(own.port);
    const token = await signInWithLock(database.app, (tx) => createSession(tx, OWNER));
    const cookie = sessionCookie(token, appUrl).split(";")[0] ?? "";
    const [name = "", value = ""] = cookie.split("=");
    if (!browser || !outside) throw new Error("The browser has not started.");
    const context = await browser.newContext({
      proxy: outside.settings,
      baseURL: appUrl,
      ignoreHTTPSErrors: true,
      colorScheme: "dark",
    });
    onTestFinished(() => context.close());
    await context.addCookies([{ name, value, url: appUrl, httpOnly: true, secure: true }]);
    return {
      appUrl,
      own,
      cookie,
      page: await context.newPage(),
      policy: await watchPolicy(context),
    };
  }

  test("a production page runs without a CSP violation", async () => {
    const { appUrl, own, cookie, page, policy } = await openOwnerBrowser();
    const isRunning = () =>
      page.waitForFunction(() => Object.keys(document).some((key) => key.startsWith("__react")));
    const isDark = () => page.evaluate(() => document.documentElement.classList.contains("dark"));

    const headers = { Host: new URL(appUrl).host, Cookie: cookie };
    for (const path of ["/", "/sign-in", PROBE]) {
      const answer = await ask(own, { path, headers });
      expect(answer.status, path).toBe(200);
      expectSecurityHeaders(answer, appUrl);
      expect(answer.headers).not.toHaveProperty("strict-transport-security");
      expect(answer.headers["cache-control"], path).toMatch(/^private,.*no-store/);
    }

    // The frame of the app with its menu, the page for everybody, not found, and an error.
    for (const [path, status] of [
      ["/", 200],
      ["/sign-in", 200],
      ["/unknown", 404],
      ["/probe/fails", 500],
    ] as const) {
      const answer = await page.goto(path);
      expect(answer?.status(), path).toBe(status);
      expect(new URL(page.url()).pathname).toBe(path);
      await isRunning();
      // The error page of Next.js has its own document. Ours comes with T-108.
      if (status !== 500) await expect.poll(isDark, { message: path }).toBe(true);
      await policy.check();
    }
    await page.goto("/");
    await page.getByRole("button", { name: "Change theme" }).click();
    await page.getByRole("menuitemradio", { name: "Light" }).click();
    await expect.poll(isDark).toBe(false);
    await policy.check();

    // React shows the global error page in the browser when the root layout has failed.
    await page.setExtraHTTPHeaders({ "X-Fail-Layout": "1" });
    expect((await page.goto("/sign-in"))?.status()).toBe(500);
    const made = readFileSync(join(folder, ".next/server/app/_global-error.html"), "utf8");
    const title = /<h1[^>]*>([^<]+)</.exec(made)?.[1] ?? "none";
    await page.getByRole("heading", { level: 1, name: title }).waitFor();
    await policy.check();
    outside?.check();
    await page.setExtraHTTPHeaders({});

    // Shows that a violation would be seen: a script in the HTML of the server, without a nonce.
    await page.goto("/probe/injected");
    await isRunning();
    expect(await page.evaluate(() => "wasInjected" in globalThis)).toBe(false);
    await expect(policy.check()).rejects.toThrow(/script-src/);
  });
});
