import { once } from "node:events";
import { request } from "node:http";
import { connect } from "node:net";
import { networkInterfaces } from "node:os";
import { expect, onTestFinished, test } from "vitest";
import { HEALTH_PORT, MAX_CONNECTIONS, startHealthServer, type Health } from "./health";

async function start(health: Health = "ok", environment: "test" | "production" = "test") {
  const server = await startHealthServer({ environment, port: 0, health: () => health });
  onTestFinished(() => server.close());
  return { ...server, url: `http://127.0.0.1:${server.port}` };
}

test("the port is the approved one", () => {
  expect(HEALTH_PORT).toBe(9464);
});

test.each<[Health, number]>([
  ["ok", 200],
  ["standby", 200],
  ["unavailable", 503],
])("/healthz says %s with %i and nothing else", async (health, status) => {
  const { url } = await start(health);
  const answer = await fetch(`${url}/healthz`);
  expect(answer.status).toBe(status);
  expect(await answer.text()).toBe(`{"status":"${health}"}`);
  expect(Object.fromEntries(answer.headers)).toEqual({
    "cache-control": "no-store",
    connection: "close",
    "content-length": String(`{"status":"${health}"}`.length),
    "content-type": "application/json",
    date: expect.any(String) as string,
    "x-content-type-options": "nosniff",
  });
});

test.each<[string, string, number]>([
  ["GET", "/", 404],
  ["GET", "/healthz/", 404],
  ["GET", "/healthz?verbose=1", 404],
  ["GET", "/readyz", 404],
  ["GET", "/metrics", 404],
  ["POST", "/marker-path", 404],
  ["POST", "/healthz", 405],
  ["HEAD", "/healthz", 405],
  ["DELETE", "/healthz", 405],
])("%s %s gets a bare %i", async (method, path, status) => {
  const { url } = await start();
  const answer = await fetch(url + path, { method, ...(method === "POST" && { body: "text" }) });
  expect(answer.status).toBe(status);
  expect(await answer.text()).toBe("");
  const names = [...answer.headers.keys()].filter((name) => name !== "content-length");
  expect(names).toEqual(status === 405 ? ["allow", "connection", "date"] : ["connection", "date"]);
});

test("a broken request gets a bare refusal", async () => {
  const { port } = await start();
  const socket = connect(port, "127.0.0.1", () => socket.write("marker\r\n\r\n"));
  const chunks: string[] = [];
  socket.on("data", (chunk) => chunks.push(chunk.toString()));
  await once(socket, "close");
  expect(chunks.join("")).toBe("HTTP/1.1 400 Bad Request\r\nConnection: close\r\n\r\n");
});

const outside = Object.values(networkInterfaces())
  .flat()
  .find((address) => address?.family === "IPv4" && !address.internal)?.address;

test.skipIf(!outside)(
  "only production listens beyond the loopback address, where Compose publishes no port",
  async () => {
    const [inTest, inProduction] = [await start("ok"), await start("ok", "production")];
    await expect(fetch(`http://${outside}:${inTest.port}/healthz`)).rejects.toThrow();
    expect((await fetch(`http://${outside}:${inProduction.port}/healthz`)).status).toBe(200);
  },
);

test("a client that never ends its request does not keep the server open", async () => {
  const server = await startHealthServer({ environment: "test", port: 0, health: () => "ok" });
  const open = request({ port: server.port, host: "127.0.0.1", method: "POST" });
  open.on("error", () => {});
  open.write("a part");
  await once(open, "socket");
  const socket = connect(server.port, "127.0.0.1").on("error", () => {});
  await once(socket, "connect");
  await server.close();
  await expect(fetch(`http://127.0.0.1:${server.port}/healthz`)).rejects.toThrow();
});

test("a port that is in use ends the start", async () => {
  const { port } = await start();
  await expect(
    startHealthServer({ environment: "test", port, health: () => "ok" }),
  ).rejects.toMatchObject({ code: "EADDRINUSE" });
});

/** Opens a connection that sends this text and then nothing more. */
async function open(port: number, text: string): Promise<{ closed: Promise<void> }> {
  const socket = connect(port, "127.0.0.1").on("error", () => {});
  // Otherwise the end that the server sends is not seen.
  socket.resume();
  const closed = new Promise<void>((resolve) => socket.on("close", () => resolve()));
  onTestFinished(() => void socket.destroy());
  await once(socket, "connect");
  socket.write(text);
  return { closed };
}

test("half-sent requests that take every connection end within the limit, and /healthz answers again", async () => {
  const { port, url } = await start();
  const startedAt = performance.now();
  // Half of a header, a body that never comes, and nothing at all.
  const parts = [
    "GET /healthz HTTP/1.1\r\nHost: a\r\nX-Part: ",
    "POST /healthz HTTP/1.1\r\nHost: a\r\nContent-Length: 9\r\n",
    "",
  ];
  const held = await Promise.all(
    Array.from({ length: MAX_CONNECTIONS }, (_, index) => open(port, parts[index % 3] ?? "")),
  );

  await Promise.all(held.map(({ closed }) => closed));
  expect((await fetch(`${url}/healthz`)).status).toBe(200);
  // 5 seconds, and Node.js looks once a second. Its default is every 30 seconds.
  expect(performance.now() - startedAt).toBeLessThan(15_000);
}, 60_000);

test("a connection above the limit is closed at once, before its request is read", async () => {
  const { port } = await start();
  await Promise.all(Array.from({ length: MAX_CONNECTIONS }, () => open(port, "")));
  const next = connect(port, "127.0.0.1").on("error", () => {});
  const closed = new Promise((resolve) => next.on("close", resolve));
  const answer: string[] = [];
  next.on("data", (chunk) => answer.push(chunk.toString()));
  next.write("GET /healthz HTTP/1.1\r\nHost: a\r\n\r\n");
  await closed;
  expect(answer).toEqual([]);
});
