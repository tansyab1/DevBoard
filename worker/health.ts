import { once } from "node:events";
import { createServer, type RequestListener } from "node:http";
import type { AddressInfo } from "node:net";
import type { Environment } from "@/platform/config";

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

/** Answers `GET /healthz` with one word. Rejects when the port is in use. */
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

/** Everything but the one question gets a status without a text. */
function answer(health: () => Health): RequestListener {
  return ({ method, url }, response) => {
    response.setHeader("Connection", "close");
    if (url !== "/healthz") return response.writeHead(404, { "Content-Length": 0 }).end();
    if (method !== "GET")
      return response.writeHead(405, { "Content-Length": 0, Allow: "GET" }).end();
    const status = health();
    const body = JSON.stringify({ status });
    return response
      .writeHead(status === "unavailable" ? 503 : 200, {
        "Cache-Control": "no-store",
        "Content-Length": body.length,
        "Content-Type": "application/json",
        "X-Content-Type-Options": "nosniff",
      })
      .end(body);
  };
}
