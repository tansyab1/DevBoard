import { expect, test, vi } from "vitest";
import { getWebDatabase } from "./index";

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
