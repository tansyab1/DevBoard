import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { afterEach, beforeEach, describe, expect, test } from "vitest";
import { readMigrations } from "./migration-files";

let folder: string;
beforeEach(() => {
  folder = mkdtempSync(join(tmpdir(), "devboard-files-"));
});
afterEach(() => rmSync(folder, { recursive: true, force: true }));

function write(path: string, content = "SELECT 1;"): void {
  mkdirSync(dirname(join(folder, path)), { recursive: true });
  writeFileSync(join(folder, path), content);
}
function migration(name: string, up?: string): void {
  write(`${name}/up.sql`, up);
  write(`${name}/down.sql`);
}

describe("readMigrations", () => {
  test("reads the migrations of DevBoard", async () => {
    const [first] = await readMigrations();
    expect(first).toMatchObject({ name: "0001_roles" });
  });

  test("sorts by number and skips the snapshots of drizzle-kit", async () => {
    for (const name of ["0010_c", "0002_b", "0001_a"]) migration(name);
    write("meta/_journal.json");
    const names = (await readMigrations(folder)).map(({ name }) => name);
    expect(names).toEqual(["0001_a", "0002_b", "0010_c"]);
  });

  test.each(["0001_moved.sql", "1_short/up.sql", "0001_Upper/up.sql"])(
    "refuses the unexpected entry %s",
    async (path) => {
      write(path);
      await expect(readMigrations(folder)).rejects.toThrow("must be named <4 digits>_<name>");
    },
  );

  test("refuses a number that is used twice", async () => {
    migration("0001_a");
    migration("0001_b");
    await expect(readMigrations(folder)).rejects.toThrow("0001_b uses a number twice");
  });

  test("refuses a migration without a way back", async () => {
    write("0001_a/up.sql");
    await expect(readMigrations(folder)).rejects.toThrow("0001_a needs up.sql and down.sql");
  });

  test.each([
    "COMMIT;",
    "SELECT 1; commit;",
    "-- note\nBEGIN; SELECT 1;",
    "/* a */ ROLLBACK",
    "START TRANSACTION;",
    "SELECT 1;\nEND;",
    "SELECT 'it''s'; COMMIT;",
    "SELECT '--'; COMMIT; SELECT '--';",
  ])("refuses a migration that controls its own transaction: %s", async (up) => {
    migration("0001_a", up);
    await expect(readMigrations(folder)).rejects.toThrow("0001_a must not begin or end");
  });

  test.each([
    "DO $$ BEGIN PERFORM 1; END $$;",
    "DO $body$ BEGIN PERFORM 1; END; $body$;",
    "SELECT '; COMMIT;';",
    "-- ; COMMIT;\nSELECT 1;",
    'CREATE TABLE "a; COMMIT;" (id int);',
  ])("accepts such words in bodies, texts, names and comments: %s", async (up) => {
    migration("0001_a", up);
    expect(await readMigrations(folder)).toHaveLength(1);
  });
});
