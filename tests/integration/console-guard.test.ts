import { spawn, type ChildProcess } from "node:child_process";
import { once } from "node:events";
import { cpSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { createServer, type AddressInfo } from "node:net";
import { dirname, join, resolve } from "node:path";
import { afterAll, beforeAll, describe, expect, onTestFinished, test, vi } from "vitest";

/**
 * Builds a small Next.js app for production with the real `instrumentation.ts` and `platform/`, and
 * reads what `next start` prints. The app lives inside the repository, because it uses its packages.
 */
const ROOT = resolve(import.meta.dirname, "../..");
const NEXT = createRequire(import.meta.url).resolve("next/dist/bin/next");
const MARKER = "marker-owner";
const UUID = /^[\da-f]{8}(-[\da-f]{4}){3}-[\da-f]{12}$/;

const PAGE = `
  export const dynamic = "force-dynamic";
  export default function Page() { throw new Error("page of ${MARKER}", { cause: "${MARKER}" }); }`;
const ROUTES: Record<string, string> = {
  "fail/route.ts": `
    export async function GET() { throw Object.assign(new Error("${MARKER}"), { code: "${MARKER}" }); }`,
  "late/route.ts": `
    export async function GET() {
      setTimeout(() => void Promise.reject(new Error("late ${MARKER}")), 10);
      setTimeout(() => { throw new Error("thrown late ${MARKER}"); }, 20);
      process.emitWarning("warning of ${MARKER}");
      return new Response("ok");
    }`,
  "id/route.ts": `
    import { logger, requestIdFrom } from "@/platform/logging";
    export async function GET(request: Request) {
      const requestId = requestIdFrom(request.headers.get("x-request-id"));
      logger.child({ requestId }).info("request finished", { url: request.url });
      return new Response(requestId);
    }`,
};

const ENV = {
  PATH: process.env.PATH,
  NODE_ENV: "production",
  NEXT_TELEMETRY_DISABLED: "1",
  DEVBOARD_ENV: "test",
  APP_URL: "http://localhost:3000",
  DATABASE_URL: `postgres://runtime:${MARKER}@127.0.0.1:1/devboard`,
  OWNER_GITHUB_ID: "1000001",
  GITHUB_APP_ID: "2000002",
  GITHUB_APP_SLUG: "octo-app",
  GITHUB_CLIENT_ID: "Iv1.octo",
  GITHUB_CLIENT_SECRET: `${MARKER}-client`,
} as const;

const folders: string[] = [];
const children: ChildProcess[] = [];

function makeApp({ guarded }: { guarded: boolean }): string {
  mkdirSync(join(ROOT, "dist"), { recursive: true });
  const folder = mkdtempSync(join(ROOT, "dist/console-guard-"));
  folders.push(folder);
  const write = (path: string, content: string) => {
    mkdirSync(dirname(join(folder, path)), { recursive: true });
    writeFileSync(join(folder, path), content);
  };
  cpSync(join(ROOT, "platform"), join(folder, "platform"), { recursive: true });
  // Without a file of its own the app would use the one in the root of the repository.
  if (guarded) cpSync(join(ROOT, "instrumentation.ts"), join(folder, "instrumentation.ts"));
  else write("instrumentation.ts", "export function register() {}");
  write("package.json", JSON.stringify({ private: true, type: "module" }));
  write(
    "tsconfig.json",
    JSON.stringify({ compilerOptions: { jsx: "react-jsx", paths: { "@/*": ["./*"] } } }),
  );
  write(
    "next.config.mjs",
    `export default { typescript: { ignoreBuildErrors: true }, turbopack: { root: ${JSON.stringify(ROOT)} } };`,
  );
  write(
    "app/layout.tsx",
    `export default ({ children }: { children: React.ReactNode }) => <html><body>{children}</body></html>;`,
  );
  write("app/page.tsx", PAGE);
  for (const [path, content] of Object.entries(ROUTES)) write(`app/${path}`, content);
  return folder;
}

function next(folder: string, args: string[], env: NodeJS.ProcessEnv) {
  const child = spawn(process.execPath, [NEXT, ...args], { cwd: folder, env });
  children.push(child);
  const chunks: string[] = [];
  child.stdout.on("data", (chunk: Buffer) => chunks.push(chunk.toString()));
  child.stderr.on("data", (chunk: Buffer) => chunks.push(chunk.toString()));
  const exited = once(child, "exit").then(([code]) => code as number | null);
  return { child, exited, output: () => chunks.join("") };
}

async function build(folder: string) {
  const { exited, output } = next(folder, ["build"], ENV);
  expect(await exited, output()).toBe(0);
}

async function start(folder: string) {
  const server = next(folder, ["start", "-H", "127.0.0.1", "-p", "0"], ENV);
  const address = await vi.waitFor(
    () => {
      const found = /http:\/\/127\.0\.0\.1:\d+/.exec(server.output());
      if (!found) throw new Error(`no address in: ${server.output()}`);
      return found[0];
    },
    { timeout: 30_000, interval: 50 },
  );
  const get = (path: string, headers = {}) => fetch(`${address}${path}`, { headers });
  const entries = () =>
    server
      .output()
      .split("\n")
      .filter((line) => line.startsWith("{"))
      .map((line) => JSON.parse(line) as { msg: string; err?: object } & Record<string, unknown>);
  return { ...server, get, entries };
}

async function stop({ child, exited }: { child: ChildProcess; exited: Promise<unknown> }) {
  child.kill("SIGTERM");
  await exited;
}

afterAll(() => {
  for (const child of children) if (child.exitCode === null) child.kill("SIGKILL");
  for (const folder of folders) rmSync(folder, { recursive: true, force: true });
});

describe("a production build with the console guard", () => {
  let folder: string;
  let server: Awaited<ReturnType<typeof start>>;

  beforeAll(async () => {
    folder = makeApp({ guarded: true });
    await build(folder);
    server = await start(folder);
  });

  test("an uncaught page error prints no marker", async () => {
    expect((await server.get(`/?q=${MARKER}`)).status).toBe(500);
    expect((await server.get(`/fail?code=${MARKER}`)).status).toBe(500);

    await vi.waitFor(() => {
      const errors = server.entries().filter((entry) => entry.err);
      expect(errors.length).toBeGreaterThanOrEqual(2);
      expect(errors[0]).toMatchObject({ level: "error", err: { class: "Error" } });
    });
    expect(server.output()).not.toContain(MARKER);
  });

  test("a late rejection prints no marker", async () => {
    expect((await server.get("/late")).status).toBe(200);

    await vi.waitFor(() => {
      const messages = server.entries().map((entry) => entry.msg);
      expect(messages).toContain("unhandled rejection");
      expect(messages).toContain("uncaught exception");
      expect(messages).toContain("process warning");
    });
    expect(server.output()).not.toContain(MARKER);
    expect((await server.get("/id")).status).toBe(200);
  });

  test("a non-UUID X-Request-Id is replaced", async () => {
    const given = "0198f2a4-7c1e-7d5a-9b3c-2f6e8a1d4c70";
    const kept = await (await server.get("/id", { "x-request-id": given })).text();
    const replaced = await (await server.get(`/id?q=${MARKER}`, { "x-request-id": MARKER })).text();

    expect(kept).toBe(given);
    expect(replaced).toMatch(UUID);
    await vi.waitFor(() => {
      const ids = server.entries().map((entry) => entry.requestId);
      expect(ids).toContain(given);
      expect(ids).toContain(replaced);
    });
    expect(server.output()).not.toContain(MARKER);
  });

  test("web does not start when a variable is missing", async () => {
    const env = { ...ENV, GITHUB_CLIENT_SECRET: "", GITHUB_APP_ID: MARKER };
    const { exited, output } = next(folder, ["start", "-H", "127.0.0.1", "-p", "0"], env);

    expect(await exited, output()).toBe(1);
    expect(output()).toContain("GITHUB_CLIENT_SECRET is missing");
    expect(output()).toContain("GITHUB_APP_ID must be a whole number above 0");
    expect(output()).not.toContain(MARKER);
  });

  /** `web` in production, with an address on a port that counts its connections. */
  async function startInProduction(query: string) {
    let connections = 0;
    const database = createServer((socket) => {
      connections += 1;
      socket.destroy();
    });
    await once(database.listen(0, "127.0.0.1"), "listening");
    const { port } = database.address() as AddressInfo;
    const env = {
      ...ENV,
      DEVBOARD_ENV: "production",
      APP_URL: "https://devboard.example",
      DATABASE_URL: `postgres://runtime:${MARKER}@127.0.0.1:${port}/devboard${query}`,
    };
    const web = next(folder, ["start", "-H", "127.0.0.1", "-p", "0"], env);
    onTestFinished(async () => {
      database.close();
      await stop(web);
    });
    return { ...web, connections: () => connections };
  }

  test.each(["", "?sslmode=disable", `?sslmode=require&${MARKER}`])(
    "web does not start in production with the database address ending %j",
    async (query) => {
      const { child, exited, output, connections } = await startInProduction(query);

      // A `web` that does start would never end.
      await vi.waitFor(() => expect(child.exitCode ?? output()).toBe(1), { timeout: 30_000 });
      await exited;
      expect(output()).toContain("DATABASE_URL m");
      expect(output()).not.toContain(MARKER);
      expect(connections()).toBe(0);
    },
  );

  test("web starts in production with checked TLS and opens no connection yet", async () => {
    const { output, connections } = await startInProduction("?sslmode=verify-full");

    await vi.waitFor(() => expect(output()).toContain("Ready in"), { timeout: 30_000 });
    expect(output()).not.toContain(MARKER);
    expect(connections()).toBe(0);
  });

  test("LOG_LEVEL reaches the routes", async () => {
    await stop(server);
    const env = { ...ENV, LOG_LEVEL: "error" };
    const quiet = next(folder, ["start", "-H", "127.0.0.1", "-p", "0"], env);
    const address = await vi.waitFor(() => {
      const found = /http:\/\/127\.0\.0\.1:\d+/.exec(quiet.output());
      if (!found) throw new Error("no address yet");
      return found[0];
    });
    await fetch(`${address}/id`);
    await fetch(`${address}/fail`);
    await vi.waitFor(() => expect(quiet.output()).toContain("error on the console"));
    expect(quiet.output()).not.toContain("request finished");
    await stop(quiet);
  });
});

/** Shows that the tests above can fail: the same app prints the marker without the guard. */
test("without the guard Next.js prints the marker", async () => {
  const folder = makeApp({ guarded: false });
  await build(folder);
  const server = await start(folder);
  await server.get("/");
  await server.get("/fail");
  await server.get("/late");
  await vi.waitFor(() => {
    for (const text of ["page of", "late", "thrown late", "warning of"]) {
      expect(server.output()).toContain(`${text} ${MARKER}`);
    }
  });
  await stop(server);
});
