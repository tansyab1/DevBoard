import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, test } from "vitest";

import vitestConfig from "../../vitest.config";
import { CoverageError, isMeasured, MEASURED, NOT_MEASURED, readReport } from "./lcov.mjs";

const RECORD = `TN:
SF:lib/a.ts
FN:1,run
FNF:1
FNH:1
FNDA:3,run
DA:1,3
DA:2,0
LF:2
LH:1
BRDA:1,0,0,3
BRDA:1,0,1,-
BRF:2
BRH:1
end_of_record
`;

let root: string;

beforeEach(async () => {
  root = await mkdtemp(join(tmpdir(), "lcov-"));
});

afterEach(async () => {
  await rm(root, { recursive: true, force: true });
});

async function read(text: string) {
  await writeFile(join(root, "lcov.info"), text);
  return readReport(root, "lcov.info");
}

describe("the lcov report", () => {
  test("gives the lines and branches of each file", async () => {
    expect(await read(RECORD)).toEqual(
      new Map([
        [
          "lib/a.ts",
          {
            lines: [
              { line: 1, isCovered: true },
              { line: 2, isCovered: false },
            ],
            branches: [
              { line: 1, isCovered: true },
              { line: 1, isCovered: false },
            ],
          },
        ],
      ]),
    );
  });

  test("an absolute path becomes a path from the root folder", async () => {
    const report = await read(RECORD.replace("lib/a.ts", join(root, "lib/a.ts")));
    expect([...report.keys()]).toEqual(["lib/a.ts"]);
  });

  test("a missing report fails", () => {
    expect(() => readReport(root, "none.info")).toThrow(CoverageError);
    expect(() => readReport(root, "none.info")).toThrow(/none\.info cannot be read.*test:coverage/);
  });

  test.each([
    ["an empty report", "", /has no files/],
    ["a report of white space only", "\n \n", /has no files/],
    ["a report that ends inside a file", RECORD.replace("end_of_record\n", ""), /ends inside/],
    ["a file inside another file", RECORD.replace("FN:1", "SF:lib/b.ts\nFN:1"), /line 3/],
    ["a record without its file", "DA:1,1\n", /line 1/],
    ["an end without its file", "end_of_record\n", /line 1/],
    ["an unknown record", RECORD.replace("FNF:1", "WHAT:1"), /line 4/],
    ["a line count that is no number", RECORD.replace("DA:1,3", "DA:1,NaN"), /line 7/],
    ["a branch without its count", RECORD.replace("BRDA:1,0,1,-", "BRDA:1,0,1"), /line 12/],
    ["the same file twice", RECORD + RECORD, /lib\/a\.ts twice/],
    ["a lost line record", RECORD.replace("DA:2,0\n", ""), /LF of lib\/a\.ts/],
    ["a wrong number of covered lines", RECORD.replace("LH:1", "LH:2"), /LH of lib\/a\.ts/],
    ["a lost branch record", RECORD.replace("BRDA:1,0,1,-\n", ""), /BRF of lib\/a\.ts/],
    ["a wrong number of covered branches", RECORD.replace("BRH:1", "BRH:2"), /BRH of lib/],
    ["a missing total", RECORD.replace("BRF:2\n", ""), /BRF of lib\/a\.ts/],
  ])("%s fails", async (_name, text, message) => {
    const reading = read(text);
    await expect(reading).rejects.toThrow(CoverageError);
    await expect(reading).rejects.toThrow(message);
  });
});

describe("the measured files", () => {
  test("are the same as in vitest.config.ts", () => {
    expect(vitestConfig.test?.coverage).toMatchObject({ include: MEASURED, exclude: NOT_MEASURED });
  });

  test.each([
    ["app/(owner)/apps/[owner]/page.tsx", true],
    ["tools/coverage/lcov.mjs", true],
    ["proxy.ts", true],
    ["lib/a.test.ts", false],
    ["platform/http/api-types.gen.ts", false],
    ["vitest.config.ts", false],
    ["tests/helpers/contract.ts", false],
    ["db/migrations/0001_roles/up.sql", false],
  ])("%s: %s", (file, expected) => {
    expect(isMeasured(file)).toBe(expected);
  });
});
