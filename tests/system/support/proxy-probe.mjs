/**
 * Runs inside the network of the stack, between a second Caddy and a server that notes what reaches it
 * in the place of `web`. Prints its notes as JSON. PROXY_AUTHORITY holds the certificate to trust.
 */
import { once } from "node:events";
import { createServer } from "node:http";
import { request } from "node:https";
import { connect } from "node:tls";

const MB = 1024 * 1024;
const PROXY = {
  host: "127.0.0.1",
  port: Number(process.argv[2]),
  servername: "localhost",
  ca: process.env.PROXY_AUTHORITY,
};
/** The name that this Caddy serves. */
const HOST = `localhost:${PROXY.port}`;
/** The only path that may have a body of 5 MB. A query tells the two requests apart. */
const WEBHOOK = "/api/webhooks/github";
const LONG_ANSWER_MS = 36_000;
/** Above every limit of the proxy, so that a missing limit fails a test and does not hang it. */
const PATIENCE_MS = 120_000;
const PIECE_BYTES = 16;
const PIECES_PER_WRITE = 4096;

const received = new Map();
const upstream = createServer((incoming, response) => {
  const note = { headers: incoming.headers, bytes: 0, isComplete: false };
  received.set(incoming.url, note);
  incoming.on("data", (data) => (note.bytes += data.length));
  incoming.on("error", () => {});
  incoming.on("end", () => {
    note.isComplete = true;
    setTimeout(() => response.end("received"), incoming.url === "/long" ? LONG_ANSWER_MS : 0);
  });
});
upstream.listen(Number(process.argv[3]), "127.0.0.1");
await once(upstream, "listening");

/** Sends a request and gives the status, or the error code when the connection ends first. */
function send(path, headers = {}, body = () => {}) {
  return new Promise((resolve) => {
    const outgoing = request({
      ...PROXY,
      path,
      headers: { host: HOST, ...headers },
      method: "POST",
      agent: false,
    });
    outgoing.on("response", (response) => {
      response.resume();
      resolve(response.statusCode);
    });
    outgoing.on("error", (error) => resolve(error.code));
    void Promise.resolve(body(outgoing)).then(() => outgoing.end());
  });
}

/** Unlike `once()`, this does not fail when the proxy cuts the connection. */
const drained = (socket) =>
  new Promise((resolve) => {
    socket.once("drain", resolve);
    socket.once("close", resolve);
  });

/** A body without a length, in chunks of 16 bytes. */
const inTinyChunks = (bytes) => async (outgoing) => {
  const chunk = `${PIECE_BYTES.toString(16)}\r\n${"x".repeat(PIECE_BYTES)}\r\n`;
  const socket = outgoing.socket ?? (await once(outgoing, "socket"))[0];
  if (socket.connecting) await once(socket, "secureConnect");
  outgoing.flushHeaders();
  const chunks = bytes / PIECE_BYTES;
  for (let sent = 0; sent < chunks && socket.writable; sent += PIECES_PER_WRITE) {
    const batch = chunk.repeat(Math.min(PIECES_PER_WRITE, chunks - sent));
    if (!socket.write(batch)) await drained(socket);
  }
};

/** Sends one byte per second after `start`, and gives the seconds until the proxy ends the connection. */
function trickle(start) {
  return new Promise((resolve) => {
    const began = performance.now();
    const socket = connect(PROXY, () => socket.write(start));
    const timer = setInterval(() => socket.write("x"), 1_000);
    const patience = setTimeout(() => socket.destroy(), PATIENCE_MS);
    socket.on("error", () => {});
    socket.resume();
    socket.on("close", () => {
      clearInterval(timer);
      clearTimeout(patience);
      resolve((performance.now() - began) / 1_000);
    });
  });
}

const forged = await send("/forged", { "x-forwarded-for": "203.0.113.66" });
const allowed = await send(
  `${WEBHOOK}?allowed`,
  { "transfer-encoding": "chunked" },
  inTinyChunks(5 * MB),
);
const tooLarge = await send(
  `${WEBHOOK}?large`,
  { "transfer-encoding": "chunked" },
  inTinyChunks(8 * MB),
);
const [longAnswer, slowHeaderSeconds, slowBodySeconds] = await Promise.all([
  send("/long"),
  trickle(`GET /slow-header HTTP/1.1\r\nHost: ${HOST}\r\nX-Slow: `),
  trickle(`POST /slow-body HTTP/1.1\r\nHost: ${HOST}\r\nContent-Length: 50000\r\n\r\n`),
]);

upstream.close();
upstream.closeAllConnections();
const failed = await send("/apps/marker-owner/marker-repo?q=marker-query", {
  referer: "https://localhost/marker-referrer",
  "x-header": "marker-header",
});

process.stdout.write(
  JSON.stringify({
    status: { forged, allowed, tooLarge, longAnswer, failed },
    slowHeaderSeconds,
    slowBodySeconds,
    received: Object.fromEntries(received),
  }),
);
