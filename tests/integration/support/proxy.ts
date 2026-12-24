import { once } from "node:events";
import { connect, createServer, type AddressInfo, type Server, type Socket } from "node:net";

/** What a test must do at its end, last entry first. */
export type CleanUps = (() => unknown)[];

/** Starts the server on a free port of the loopback address. */
export async function listen(server: Server, cleanUps: CleanUps): Promise<number> {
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

/**
 * Stands between `web` and PostgreSQL. While `isSilent`, it is like a cut cable: neither side hears from
 * the other, not even that it closed. It emits `swallowed` for what `web` sends.
 */
export async function proxyTo(databaseUrl: string, cleanUps: CleanUps) {
  const url = new URL(databaseUrl);
  const { hostname, port } = url;
  const state = { isSilent: false, connections: 0 };
  const sockets = new Set<Socket>();
  const server = createServer((socket) => {
    state.connections += 1;
    sockets.add(socket);
    const upstream = connect(Number(port), hostname);
    upstream.on("error", () => {});
    upstream.on("data", (data) => {
      if (!state.isSilent) socket.write(data);
    });
    upstream.on("close", () => {
      if (!state.isSilent) socket.destroy();
    });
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
  url.port = String(await listen(server, cleanUps));
  const disconnect = () => {
    for (const socket of sockets) socket.destroy();
  };
  return { url: url.href, server, state, disconnect };
}
