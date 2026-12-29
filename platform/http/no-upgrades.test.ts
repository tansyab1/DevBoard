import { once } from "node:events";
import http, { type Server } from "node:http";
import { connect, type AddressInfo } from "node:net";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { scripts } from "@/package.json";

const PRELOAD = "platform/http/no-upgrades.ts";
const original = http.createServer;
let server: Server | undefined;

beforeEach(() => vi.resetModules());
afterEach(() => {
  server?.close();
  server?.closeAllConnections();
  server = undefined;
  http.createServer = original;
});

/** Asks for a WebSocket and gives the first line of the answer. */
async function askForUpgrade(target: Server): Promise<string | undefined> {
  // Next.js listens for upgrades and leaves the ones that it does not know without an answer.
  target.on("upgrade", (_, socket) => socket.end("upgraded\r\n"));
  target.listen(0, "127.0.0.1");
  await once(target, "listening");
  const socket = connect((target.address() as AddressInfo).port, "127.0.0.1");
  socket.write("GET /x HTTP/1.1\r\nHost: x\r\nConnection: Upgrade\r\nUpgrade: websocket\r\n\r\n");
  const [data] = (await once(socket, "data")) as [Buffer];
  socket.destroy();
  return data.toString().split("\r\n")[0];
}

test("control: without the file the request goes to the listener for upgrades", async () => {
  server = http.createServer((_, response) => response.end());
  expect(await askForUpgrade(server)).toBe("upgraded");
});

test("a request for an upgrade becomes an ordinary request", async () => {
  await import("./no-upgrades");
  server = http.createServer((_, response) => response.end());
  expect(await askForUpgrade(server)).toBe("HTTP/1.1 200 OK");
});

test("the other options and the listener stay, as Next.js passes them", async () => {
  await import("./no-upgrades");
  const listener = vi.fn((_: unknown, response: http.ServerResponse) => {
    response.writeHead(204).end();
  });
  server = http.createServer({ keepAliveTimeout: 1_234 }, listener);
  expect(server.keepAliveTimeout).toBe(1_234);
  expect(await askForUpgrade(server)).toBe("HTTP/1.1 204 No Content");
  expect(listener).toHaveBeenCalledOnce();
});

test("a Node.js that does not know the option starts no server", async () => {
  http.createServer = (() => ({})) as unknown as typeof http.createServer;
  await import("./no-upgrades");
  expect(() => http.createServer()).toThrow("cannot refuse upgrades");
});

test("pnpm start loads the file, and the development server, which needs upgrades, does not", () => {
  expect(scripts.start).toContain(`node --import ./${PRELOAD} `);
  expect(JSON.stringify({ ...scripts, start: "" })).not.toContain("no-upgrades");
});
