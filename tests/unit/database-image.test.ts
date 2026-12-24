import { readFileSync } from "node:fs";
import { join } from "node:path";
import { expect, test } from "vitest";
import { parse } from "yaml";
import { IMAGE } from "@/tests/integration/support/container";

test("the tests use exactly the database of compose.yaml, by its digest", () => {
  const compose = parse(readFileSync(join(import.meta.dirname, "../../compose.yaml"), "utf8")) as {
    services: { db: { image: string } };
  };
  expect(IMAGE).toBe(compose.services.db.image);
  expect(IMAGE).toMatch(/^postgres:\d+\.\d+@sha256:[0-9a-f]{64}$/);
});
