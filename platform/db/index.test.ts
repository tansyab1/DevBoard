import { describe, expect, onTestFinished, test, vi } from "vitest";
import { ConfigError } from "@/platform/config";
import { getWebDatabase, openJobsPool } from "./index";

test("web has one pool with the address of its configuration", async () => {
  const settings = {
    DEVBOARD_ENV: "test",
    APP_URL: "http://localhost:3000",
    DATABASE_URL: "postgres://user@db.test/devboard",
    OWNER_GITHUB_ID: "1",
    GITHUB_APP_ID: "1",
    GITHUB_APP_SLUG: "devboard-test",
    GITHUB_CLIENT_ID: "fake",
    GITHUB_CLIENT_SECRET: "fake",
  };
  for (const [name, value] of Object.entries(settings)) vi.stubEnv(name, value);

  const database = getWebDatabase();

  expect(getWebDatabase()).toBe(database);
  expect(database.$client.options).toMatchObject({
    host: "db.test",
    database: "devboard",
    max: 10,
  });
  // The server closed an idle connection. The process must go on.
  expect(() => database.$client.emit("error", new Error("lost"))).not.toThrow();
  await database.$client.end();
});

describe("the pool of pg-boss", () => {
  const address = "postgres://user@db.test/devboard";

  test("has 4 connections and limits of 60 seconds", async () => {
    const pool = openJobsPool({ environment: "test", databaseUrl: address });
    expect(pool.options).toMatchObject({
      host: "db.test",
      max: 4,
      statement_timeout: 60_000,
      options: "-c transaction_timeout=60000 -c client_connection_check_interval=5000",
    });
    expect(() => pool.emit("error", new Error("lost"))).not.toThrow();
    await pool.end();
  });

  test("gives a silent connection up only after the 60 seconds of PostgreSQL", async () => {
    vi.useFakeTimers();
    onTestFinished(() => void vi.useRealTimers());
    const pool = openJobsPool({ environment: "test", databaseUrl: address });
    const end = vi.fn();
    pool.emit("acquire", { end });
    await vi.advanceTimersByTimeAsync(60_000);
    expect(end).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(5_000);
    expect(end).toHaveBeenCalledOnce();
    await pool.end();
  });

  test("keeps the rules for TLS", async () => {
    const open = (query: string) =>
      openJobsPool({ environment: "production", databaseUrl: `${address}${query}` });
    for (const query of ["", "?sslmode=disable", "?sslmode=require"]) {
      expect(() => open(query), query).toThrow(ConfigError);
    }
    const pool = open("?sslmode=verify-full");
    expect(pool.options.ssl).toMatchObject({ rejectUnauthorized: true, minVersion: "TLSv1.2" });
    await pool.end();
  });
});
