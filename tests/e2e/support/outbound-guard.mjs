/*
 * Loaded into `web` and `worker` before their own code (compose.browser.yaml). Refuses every connection to
 * a host outside the test stack, so none leaves, and writes one line for it to the log of the container.
 */
import { writeSync } from "node:fs";
import { isIP, Socket } from "node:net";

const STDERR = 2;
/** The names of the stack: the fake GitHub for `worker`, and the database. */
const INSIDE = new Set(["localhost", "github.test", "db", "::1"]);
const isInside = (host) => INSIDE.has(host) || (isIP(host) === 4 && host.startsWith("127."));

/** `connect(options)`, `connect(port, host)`, `connect(path)`, or the list that `net.connect` makes of it. */
function targetOf([first, second]) {
  if (Array.isArray(first)) return targetOf(first);
  if (typeof first === "object" && first !== null) return first;
  if (typeof first === "string" && Number.isNaN(Number(first))) return { path: first };
  return { port: first, host: typeof second === "string" ? second : undefined };
}

const connect = Socket.prototype.connect;
Socket.prototype.connect = function guardedConnect(...input) {
  const { path, port, host = "localhost" } = targetOf(input);
  if (path || isInside(host)) return connect.apply(this, input);
  writeSync(STDERR, `[outside-request] ${host}:${port}\n`);
  process.nextTick(() => this.destroy(new Error("The test stack refuses outside hosts.")));
  return this;
};
