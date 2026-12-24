import { expect, test, vi } from "vitest";
import { readMigrations } from "./migration-files";
import { MIGRATION_NAMES } from "./migration-names";

test("the list has the name of every migration in db/migrations, in their order", async () => {
  expect(MIGRATION_NAMES).toEqual((await readMigrations()).map(({ name }) => name));
});

// Otherwise Next.js copies the whole project, with the documentation, into the build of `web`.
test("web loads no code that reads the folder of migrations", async () => {
  vi.resetModules();
  vi.doMock("./migration-files", () => {
    throw new Error("loaded");
  });
  await expect(import("./index")).resolves.toHaveProperty("isSchemaCurrent");
});
