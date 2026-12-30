import { sql } from "drizzle-orm";
import { once } from "node:events";
import { afterEach, expect, test, vi } from "vitest";
import { openDatabase, type Database } from "@/platform/db";
import { setupPostgres } from "./support/postgres";
import { proxyTo, type CleanUps } from "./support/proxy";

/** The deletion of all data may take this long (ADR-0007), so no limit may be shorter. */
const LONGEST_TRANSACTION_MS = 30_000;
const LIMIT_MS = 35_000;

const postgres = setupPostgres();
const cleanUps: CleanUps = [];

afterEach(async () => {
  vi.useRealTimers();
  for (const cleanUp of cleanUps.splice(0).toReversed()) await cleanUp();
});

async function openThroughProxy() {
  const proxy = await proxyTo((await postgres.createDatabase()).appUrl, cleanUps);
  const database = openDatabase("web", { environment: "test", databaseUrl: proxy.url });
  cleanUps.push(() => database.$client.end());
  return { ...proxy, database };
}

const one = (database: Pick<Database, "execute">) => database.execute(sql`SELECT 1 AS one`);

test.each<[string, (database: Database, goSilent: () => void) => Promise<unknown>]>([
  [
    "a query",
    (database, goSilent) => {
      goSilent();
      return one(database);
    },
  ],
  [
    "a transaction, whose ROLLBACK gets no answer either,",
    (database, goSilent) =>
      database.transaction(async (transaction) => {
        await one(transaction);
        goSilent();
        await one(transaction);
      }),
  ],
])("%s on a silent connection ends and gives the connection up", async (_name, work) => {
  const { database, server, state } = await openThroughProxy();
  await one(database);

  vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
  const swallowed = once(server, "swallowed");
  const settled = vi.fn<(outcome: string) => void>();
  const result = work(database, () => {
    state.isSilent = true;
  }).then(
    () => settled("fulfilled"),
    () => settled("rejected"),
  );
  await swallowed;
  await vi.advanceTimersByTimeAsync(LONGEST_TRANSACTION_MS);
  expect(settled).not.toHaveBeenCalled();

  await vi.advanceTimersByTimeAsync(LIMIT_MS - LONGEST_TRANSACTION_MS);
  await result;
  expect(settled).toHaveBeenCalledWith("rejected");
  expect(database.$client.totalCount).toBe(0);

  vi.useRealTimers();
  await vi.waitUntil(() => state.connections === 0);
  state.isSilent = false;
  expect((await one(database)).rows).toEqual([{ one: 1 }]);
});

test("a connection that is lost inside a transaction rejects it and does not end the process", async () => {
  const { database, disconnect, state } = await openThroughProxy();
  const lost = database.transaction(async () => {
    disconnect();
    await vi.waitUntil(() => state.connections === 0);
  });
  await expect(lost).rejects.toThrow();
  expect(database.$client.totalCount).toBe(0);
});

test("a connection in use often, or idle for a while, is not given up", async () => {
  const { $client: pool } = (await openThroughProxy()).database;
  vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });

  const client = await pool.connect();
  client.release();
  // Ten uses of 5 seconds each, together longer than the limit.
  for (let use = 0; use < 10; use += 1) {
    const again = await pool.connect();
    expect(again).toBe(client);
    await vi.advanceTimersByTimeAsync(5_000);
    expect((await again.query("SELECT 1 AS one")).rows).toEqual([{ one: 1 }]);
    again.release();
  }
});
