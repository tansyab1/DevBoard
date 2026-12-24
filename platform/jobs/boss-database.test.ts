import { expect, test } from "vitest";
import { createLogger } from "@/platform/logging";
import { codesOnly } from "./boss-database";

async function failWith(error: unknown) {
  const lines: string[] = [];
  const log = createLogger((line) => lines.push(line));
  const database = codesOnly(() => Promise.reject(error as Error), log);
  const stored: unknown = await database.executeSql("select 1").catch((reason: unknown) => reason);
  return { stored, lines };
}

const withCode = (code: string) =>
  Object.assign(new Error("marker"), { code, detail: "marker", query: "marker" });

test.each([
  ["a code of PostgreSQL", withCode("57014"), "57014"],
  ["a code of Node.js", withCode("ECONNREFUSED"), "ECONNREFUSED"],
  ["a code in the cause", new Error("marker", { cause: withCode("40P01") }), "40P01"],
  ["a text as code", withCode("marker of a repository"), "UNKNOWN"],
  // node-postgres gives these no code, and pg-boss tries again only for a code that it knows.
  ["a lost connection", new Error("Connection terminated unexpectedly"), "CONNECTION_CLOSED"],
  [
    "a broken client",
    new Error("Client has encountered a connection error and is not queryable"),
    "CONNECTION_CLOSED",
  ],
  ["another error", new TypeError("marker"), "UNKNOWN"],
  ["no error at all", "marker", "UNKNOWN"],
])("pg-boss sees only the code: %s", async (_name, error, code) => {
  const { stored, lines } = await failWith(error);
  expect(stored).toMatchObject({ name: "JobDatabaseError", code });
  expect((stored as Error).stack).toBeUndefined();
  expect(JSON.stringify(stored) + String(stored)).not.toContain("marker");
  expect(lines).toHaveLength(1);
  expect(lines.join("")).not.toContain("marker");
});

test("an answer passes unchanged", async () => {
  const log = createLogger(() => {});
  const database = codesOnly((text, values) => Promise.resolve({ rows: [text, values] }), log);
  expect(await database.executeSql("select $1", [1])).toEqual({ rows: ["select $1", [1]] });
});
