import { once } from "node:events";
import { createServer, type RequestListener, type ServerResponse } from "node:http";
import type { AddressInfo } from "node:net";
import type { Environment } from "@/platform/config";
import { metricsReader } from "./metrics";

/** `standby`: another worker holds the lock, or this one has not started its work yet. */
export type Health = "ok" | "standby" | "unavailable";

/** ADR-0008. No Compose file publishes it. */
export const HEALTH_PORT = 9464;
/** A client that sends its request slowly must not hold connections. */
const REQUEST_LIMIT_MS = 5_000;
/** How often Node.js looks for such clients. Its default of 30 seconds would make the limit that long. */
const REQUEST_CHECK_MS = 1_000;
export const MAX_CONNECTIONS = 50;

interface HealthOptions {
  readonly environment: Environment;
  /** For tests. */
  readonly port?: number | undefined;
  readonly health: () => Health;
}

export interface HealthServer {
  readonly port: number;
  close(): Promise<void>;
}

/** Answers `GET /healthz` with one word, and `GET /metrics` while this worker works. Rejects when the port is in use. */
export async function startHealthServer(options: HealthOptions): Promise<HealthServer> {
  const { environment, port = HEALTH_PORT, health } = options;
  const server = createServer(
    {
      requestTimeout: REQUEST_LIMIT_MS,
      headersTimeout: REQUEST_LIMIT_MS,
      connectionsCheckingInterval: REQUEST_CHECK_MS,
    },
    answer(health),
  );
  server.maxConnections = MAX_CONNECTIONS;
  // Outside production only the loopback address, as `web` does (architecture §8).
  server.listen({ port, host: environment === "production" ? "0.0.0.0" : "127.0.0.1" });
  await once(server, "listening");

  return {
    port: (server.address() as AddressInfo).port,
    async close() {
      const closed = once(server, "close");
      server.close();
      server.closeAllConnections();
      await closed;
    },
  };
}

/** Everything but the two questions gets a status without a text. */
function answer(health: () => Health): RequestListener {
  return ({ method, url }, response) => {
    response.setHeader("Connection", "close");
    const readMetrics = url === "/metrics" ? metricsReader() : undefined;
    if (url !== "/healthz" && !readMetrics) return refuse(response, 404);
    if (method !== "GET") return refuse(response.setHeader("Allow", "GET"), 405);
    if (readMetrics) {
      // It never rejects.
      void readMetrics().then((found) => {
        if (found) send(response, 200, found.contentType, found.text);
        else refuse(response, 503);
      });
      return;
    }
    const status = health();
    const code = status === "unavailable" ? 503 : 200;
    send(response, code, "application/json", JSON.stringify({ status }));
  };
}

const refuse = (response: ServerResponse, status: number) =>
  void response.writeHead(status, { "Content-Length": 0 }).end();

const send = (response: ServerResponse, status: number, contentType: string, body: string) =>
  void response
    .writeHead(status, {
      "Cache-Control": "no-store",
      "Content-Length": Buffer.byteLength(body),
      "Content-Type": contentType,
      "X-Content-Type-Options": "nosniff",
    })
    .end(body);
