import { beforeEach, expect, test, vi } from "vitest";
import { readHiddenFacts } from "@/app/(owner)/settings/apps/read-hidden-facts";
import type { Database } from "@/platform/db";
import type * as DatabaseModule from "@/platform/db";
import * as schema from "@/platform/db/schema";
import { logger } from "@/platform/logging";
import { createFactories } from "@/tests/factories";
import { setupPostgres } from "./support/postgres";

const { getWebDatabase } = vi.hoisted(() => ({ getWebDatabase: vi.fn<() => Database>() }));
vi.mock("@/platform/db", async (importOriginal) => ({
  ...(await importOriginal<typeof DatabaseModule>()),
  getWebDatabase,
}));

const postgres = setupPostgres();
const HIDDEN_AT = new Date("2026-12-03T06:00:00.000Z");

beforeEach(async () => {
  getWebDatabase.mockReturnValue((await postgres.createDatabase()).app);
});

test("the date and the repository ID of each hidden app, and nothing of the visible ones", async () => {
  const make = createFactories({ now: new Date("2026-12-29T06:00:00.000Z") });
  const hidden = make.app({ visibility: "hidden", hiddenAt: HIDDEN_AT });
  await getWebDatabase().insert(schema.apps).values([hidden, make.app()]);

  expect(await readHiddenFacts()).toEqual({
    [hidden.id ?? ""]: {
      hiddenAt: HIDDEN_AT.toISOString(),
      repositoryId: String(hidden.githubRepoId),
    },
  });
});

test("without the database the page opens without the dates", async () => {
  const error = vi.spyOn(logger, "error").mockImplementation(() => {});
  getWebDatabase.mockImplementation(() => {
    throw new Error("no database");
  });
  expect(await readHiddenFacts()).toEqual({});
  expect(error).toHaveBeenCalledOnce();
});
