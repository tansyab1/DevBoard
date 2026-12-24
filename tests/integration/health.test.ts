import { sql } from "drizzle-orm";
import { once } from "node:events";
import { connect, createServer, type AddressInfo, type Server, type Socket } from "node:net";
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import type * as DatabaseModule from "@/platform/db";
import { openDatabase, type Database } from "@/platform/db";
import { MIGRATION_NAMES } from "@/platform/db/migration-names";
import { expectContractResponse } from "@/tests/helpers/contract";
import { setupPostgres } from "./support/postgres";

const { getWebDatabase } = vi.hoisted(() => ({ getWebDatabase: vi.fn<() => Database>() }));
vi.mock("@/platform/db", async (importOriginal) => ({
  ...(await importOriginal<typeof DatabaseModule>()),
  getWebDatabase,
}));

/** How long a probe may wait. */
const LIMIT_MS = 2_000;
/** After this time the pool gives up a connection that was never made. */
const CONNECT_LIMIT_MS = 5_000;

type Path = "/healthz" | "/readyz";

/** The rate limit is the real one, and it reads the configuration of `web`. */
const SETTINGS = {
  DEVBOARD_ENV: "test",
  APP_URL: "http://localhost:3000",
  DATABASE_URL: "postgres://user@db.test/devboard",
  OWNER_GITHUB_ID: "1",
  GITHUB_APP_ID: "1",
  GITHUB_APP_SLUG: "devboard-test",
  GITHUB_CLIENT_ID: "fake",
  GITHUB_CLIENT_SECRET: "fake",
};

const postgres = setupPostgres();

let lines: string[];
let get: (path: Path, headers?: Record<string, string>) => Promise<Response>;
const cleanUps: (() => unknown)[] = [];

beforeEach(async () => {
  for (const [name, value] of Object.entries(SETTINGS)) vi.stubEnv(name, value);
  // Each test gets routes that remember no check of an earlier test.
  vi.resetModules();
  const { createLogger, logger } = await import("@/platform/logging");
  lines = [];
  const capture = createLogger((line) => lines.push(line));
  vi.spyOn(logger, "child").mockImplementation((fields) => capture.child(fields));

  const routes = {
    "/healthz": (await import("@/app/healthz/route")).GET,
    "/readyz": (await import("@/app/readyz/route")).GET,
  };
  get = (path, headers = {}) =>
    routes[path](new Request(new URL(path, "http://localhost"), { headers }), {
      params: Promise.resolve({}),
    });
});

afterEach(async () => {
  vi.useRealTimers();
  for (const cleanUp of cleanUps.splice(0).toReversed()) await cleanUp();
});

function connectWebTo(databaseUrl: string): Database {
  const database = openDatabase("web", { environment: "test", databaseUrl });
  getWebDatabase.mockReturnValue(database);
  cleanUps.push(() => database.$client.end());
  return database;
}

/** Only timers are faked, so sockets go on and no assertion depends on the speed of the machine. */
const holdTime = () => vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });

async function listen(server: Server): Promise<number> {
  const sockets = new Set<Socket>();
  server.on("connection", (socket: Socket) => {
    sockets.add(socket);
    socket.on("error", () => {}).on("close", () => sockets.delete(socket));
  });
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  cleanUps.push(() => {
    for (const socket of sockets) socket.destroy();
    server.close();
  });
  return (server.address() as AddressInfo).port;
}

/** A server that accepts connections and never answers. */
async function silentServer() {
  const sockets: Socket[] = [];
  const server = createServer((socket) => sockets.push(socket.resume()));
  const port = await listen(server);
  return { url: `postgres://probe-user@127.0.0.1:${port}/probe-database`, server, sockets };
}

/** Stands between `web` and PostgreSQL. While `isSilent`, it swallows what `web` sends, with an event. */
async function proxyTo(databaseUrl: string) {
  const url = new URL(databaseUrl);
  const { hostname, port } = url;
  const state = { isSilent: false, connections: 0 };
  const sockets = new Set<Socket>();
  const server = createServer((socket) => {
    state.connections += 1;
    sockets.add(socket);
    const upstream = connect(Number(port), hostname);
    upstream.on("error", () => socket.destroy()).pipe(socket);
    socket.on("close", () => {
      state.connections -= 1;
      upstream.destroy();
    });
    socket.on("data", (data) => {
      if (state.isSilent) server.emit("swallowed");
      else upstream.write(data);
    });
  });
  url.hostname = "127.0.0.1";
  url.port = String(await listen(server));
  const disconnect = () => {
    for (const socket of sockets) socket.destroy();
  };
  return { url: url.href, server, state, disconnect };
}

async function expectStatus(answer: Response, path: Path, status: 200 | 503): Promise<void> {
  await expectContractResponse(answer, { method: "GET", path, status });
  expect(answer.headers.get("Cache-Control")).toBe("private, no-store");
  expect(await answer.json()).toEqual({ status: status === 200 ? "ok" : "unavailable" });
}

describe("readiness", () => {
  test("readyz is 200 with a current schema, also while no worker runs", async () => {
    connectWebTo((await postgres.createDatabase()).appUrl);
    await expectStatus(await get("/readyz"), "/readyz", 200);
  });

  test("readyz is 503 without a database or with missing migrations", async () => {
    const closed = await silentServer();
    closed.server.close();
    await once(closed.server, "close");
    connectWebTo(closed.url);
    await expectStatus(await get("/readyz"), "/readyz", 503);

    connectWebTo((await postgres.createDatabase({ migrated: false })).appUrl);
    await expectStatus(await get("/readyz"), "/readyz", 503);

    const behind = await postgres.createDatabase();
    await behind.owner.execute(sql`DELETE FROM migrations.applied`);
    connectWebTo(behind.appUrl);
    await expectStatus(await get("/readyz"), "/readyz", 503);
  });

  test("probes of a database that never answers get 503 in time and share one connection", async () => {
    const { url, server, sockets } = await silentServer();
    connectWebTo(url);
    holdTime();

    const connected = once(server, "connection");
    const answers = Promise.all(Array.from({ length: 20 }, () => get("/readyz")));
    await connected;
    await vi.advanceTimersByTimeAsync(LIMIT_MS);
    for (const answer of await answers) await expectStatus(answer, "/readyz", 503);
    expect(sockets).toHaveLength(1);

    await vi.advanceTimersByTimeAsync(CONNECT_LIMIT_MS - LIMIT_MS);
    vi.useRealTimers();
    await vi.waitFor(() => expect(sockets[0]?.closed).toBe(true));
  });

  test("a database that falls silent costs no connection, and readyz recovers", async () => {
    const { url, server, state } = await proxyTo((await postgres.createDatabase()).appUrl);
    const { $client: pool } = connectWebTo(url);
    await expectStatus(await get("/readyz"), "/readyz", 200);

    state.isSilent = true;
    holdTime();
    const swallowed = once(server, "swallowed");
    const answer = get("/readyz");
    await swallowed;
    await vi.advanceTimersByTimeAsync(LIMIT_MS);
    await expectStatus(await answer, "/readyz", 503);
    vi.useRealTimers();
    expect(pool.totalCount).toBe(0);
    await vi.waitUntil(() => state.connections === 0);

    state.isSilent = false;
    await expectStatus(await get("/readyz"), "/readyz", 200);
    expect(pool.idleCount).toBe(1);
  });

  test("a connection that is lost during the check gives 503 and does not end the process", async () => {
    const { url, server, state, disconnect } = await proxyTo(
      (await postgres.createDatabase()).appUrl,
    );
    const { $client: pool } = connectWebTo(url);
    await expectStatus(await get("/readyz"), "/readyz", 200);

    state.isSilent = true;
    const swallowed = once(server, "swallowed");
    const answer = get("/readyz");
    await swallowed;
    disconnect();
    await expectStatus(await answer, "/readyz", 503);
    expect(pool.totalCount).toBe(0);
  });

  test("many probes in a row use one connection again and leave no listener on it", async () => {
    const { $client: pool } = connectWebTo((await postgres.createDatabase()).appUrl);
    await get("/readyz");
    const client = await pool.connect();
    const before = client.listenerCount("error");
    client.release();

    for (let probe = 0; probe < 5; probe += 1) {
      await expectStatus(await get("/readyz"), "/readyz", 200);
    }
    expect(pool.totalCount).toBe(1);
    expect(await pool.connect()).toBe(client);
    expect(client.listenerCount("error")).toBe(before);
    client.release();
  });
});

describe("the rate limit", () => {
  const PROXIED = { "X-Forwarded-For": "192.0.2.1" };

  test.each([
    { hops: "0", proxied: 429, why: "all clients share one counter" },
    { hops: "1", proxied: 200, why: "the proxy names the client" },
  ])("probes pass with TRUSTED_PROXY_HOPS=$hops, where $why", async ({ hops, proxied }) => {
    vi.stubEnv("TRUSTED_PROXY_HOPS", hops);
    connectWebTo((await postgres.createDatabase()).appUrl);

    // One minute of probes every 5 seconds, from inside the container and through the proxy: 48 reads.
    for (let probe = 0; probe < 12; probe += 1) {
      await expectStatus(await get("/healthz"), "/healthz", 200);
      await expectStatus(await get("/readyz"), "/readyz", 200);
      await expectStatus(await get("/healthz", PROXIED), "/healthz", 200);
      await expectStatus(await get("/readyz", PROXIED), "/readyz", 200);
    }

    while ((await get("/healthz")).status === 200);
    expect((await get("/healthz", PROXIED)).status).toBe(proxied);
  });
});

describe("liveness", () => {
  test("healthz stays 200", async () => {
    const { url, sockets } = await silentServer();
    connectWebTo(url);
    await expectStatus(await get("/healthz"), "/healthz", 200);
    expect(getWebDatabase).not.toHaveBeenCalled();
    expect(sockets).toHaveLength(0);
  });
});

test("answers hold no names", async () => {
  const [migrated, behind] = [await postgres.createDatabase(), await postgres.createDatabase()];
  await behind.owner.execute(sql`DELETE FROM migrations.applied`);
  const missing = new URL(migrated.appUrl);
  missing.pathname = "/missing-database";
  const refused = await silentServer();
  refused.server.close();

  const texts: string[] = [];
  for (const url of [migrated.appUrl, behind.appUrl, missing.href, refused.url]) {
    connectWebTo(url);
    for (const path of ["/healthz", "/readyz"] as const) {
      const answer = await get(path);
      texts.push(JSON.stringify([...answer.headers]), await answer.text());
    }
  }

  const { username, password, hostname, port } = new URL(migrated.appUrl);
  const names = [migrated.name, behind.name, "missing-database", "probe-", username, password];
  const output = [...texts, ...lines].join("\n");
  for (const name of [
    ...names,
    ...MIGRATION_NAMES,
    hostname,
    "127.0.0.1",
    `:${port}`,
    "PostgreSQL",
  ]) {
    expect(output).not.toContain(name);
  }
  // The four good answers of /healthz and the one of /readyz are at level debug.
  expect(lines.map((line) => JSON.parse(line) as unknown)).toMatchObject([
    { level: "error", route: "/readyz", err: { class: "MigrationsMissingError" } },
    { level: "error", route: "/readyz", err: { sqlState: "3D000" } },
    { level: "error", route: "/readyz", err: { code: "ECONNREFUSED" } },
  ]);
});
