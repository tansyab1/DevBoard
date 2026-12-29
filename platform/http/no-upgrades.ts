import http, { type RequestListener, type ServerOptions } from "node:http";
import { syncBuiltinESMExports } from "node:module";

/*
 * Loaded with `node --import` before `next start`. DevBoard uses no upgrades, such as to a WebSocket, but
 * Next.js listens for them. It neither answers nor closes one for an address that it does not know, so
 * anybody could fill the memory of `web` with sockets. It has no setting for this, and its server exists
 * before `instrumentation.ts` runs. With this file every such request is an ordinary one.
 */
const { createServer } = http;
const refuseUpgrade = () => false;

function createServerWithoutUpgrades(
  first?: ServerOptions | RequestListener,
  second?: RequestListener,
) {
  const [options, listener] = typeof first === "function" ? [{}, first] : [first, second];
  const server = createServer({ ...options, shouldUpgradeCallback: refuseUpgrade }, listener);
  // Node.js ignores an option that it does not know. Without this check `web` would run unprotected.
  if (Reflect.get(server, "shouldUpgradeCallback") !== refuseUpgrade) {
    throw new Error(`Node.js ${process.version} cannot refuse upgrades. It needs 24.9 or later.`);
  }
  return server;
}

Object.assign(http, { createServer: createServerWithoutUpgrades });
syncBuiltinESMExports();
