import { EventEmitter } from "node:events";
import type { PgBoss } from "pg-boss";
import { expect, test } from "vitest";
import { createLogger } from "@/platform/logging";
import { JobDatabaseError } from "./boss-database";
import { logEvents } from "./events";

function listen() {
  const lines: Record<string, unknown>[] = [];
  const boss = new EventEmitter();
  const log = createLogger((line) => lines.push(JSON.parse(line) as Record<string, unknown>));
  logEvents(boss as unknown as PgBoss, log);
  return { boss, lines };
}

test("an error event is logged without its text", () => {
  const { boss, lines } = listen();
  // pg-boss copies an error into a plain object and adds the queue.
  const { message, stack } = new Error("marker");
  boss.emit("error", { name: "error", code: "23503", detail: "marker", message, stack });
  expect(lines).toMatchObject([{ level: "error", err: { sqlState: "23503" } }]);
  expect(JSON.stringify(lines)).not.toContain("marker");
});

test("an error that the adapter has logged is not logged twice", () => {
  const { boss, lines } = listen();
  const error = new JobDatabaseError("57014");
  boss.emit("error", { ...error, message: error.message, stack: error.stack });
  expect(lines).toEqual([]);
});

test("a warning keeps its type and queue, not its text or SQL", () => {
  const { boss, lines } = listen();
  const data = { type: "slow_query", queue: "app-sync", sql: "marker", values: ["marker"] };
  boss.emit("warning", { message: "marker", data });
  boss.emit("warning", { message: "marker", data: { type: { text: "marker" }, queue: 1 } });
  expect(lines).toMatchObject([{ level: "warn", type: "slow_query", queue: "app-sync" }, {}]);
  expect(JSON.stringify(lines)).not.toContain("marker");
});
