import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, test } from "vitest";
import { expectedLoad, limitsFor } from "./limits.mjs";
import { instanceOf, k6Command, loadFilesIn } from "./load-files";

let folder: string;
beforeEach(() => {
  folder = mkdtempSync(join(tmpdir(), "devboard-load-"));
});
afterEach(() => rmSync(folder, { recursive: true }));
const add = (...names: string[]) => names.forEach((name) => writeFileSync(join(folder, name), ""));

describe("which files are load tests", () => {
  test("takes each file but the fixture, tests, other types and folders", () => {
    add("reads.ts", "import-100.ts", "fixture.ts", "reads.test.ts", "types.d.ts", "notes.md");
    mkdirSync(join(folder, "support.ts"));
    expect(loadFilesIn(folder)).toEqual(["import-100.ts", "reads.ts"]);
  });

  test("takes only the wanted ones, and refuses an unknown one or an address", () => {
    add("reads.ts", "import-100.ts");
    expect(loadFilesIn(folder, ["reads.ts"])).toEqual(["reads.ts"]);
    expect(() => loadFilesIn(folder, ["raeds.ts"])).toThrow("raeds.ts");
    expect(() => loadFilesIn(folder, ["https://devboard.example"])).toThrow("no load test");
  });

  test("a run that would measure nothing fails", () => {
    add("fixture.ts");
    expect(() => loadFilesIn(folder)).toThrow("nothing is measured");
  });
});

describe("what a load test starts with", () => {
  test.each([
    ["", "fixture"],
    ['import http from "k6/http";\n// @instance empty\n', "empty"],
    ["// @instance fixture\n", "fixture"],
  ])("%j starts with: %s", (source, expected) => {
    expect(instanceOf(source)).toBe(expected);
  });

  test("refuses another word", () => {
    expect(() => instanceOf("// @instance emtpy\n")).toThrow("emtpy");
  });
});

test("k6 may reach 127.0.0.0/8 only", () => {
  const ranges = k6Command("reads.ts").flatMap((argument) => {
    const [, address, bits] = /^--blacklist-ip=([\d.]+)\/(\d+)$/.exec(argument) ?? [];
    if (!address) return [];
    const [first = 0] = address.split(".").map(Number);
    return [{ first, last: first + 2 ** (8 - Number(bits)) - 1 }];
  });
  const isRefused = (byte: number) =>
    ranges.some(({ first, last }) => byte >= first && byte <= last);
  const allowed = Array.from({ length: 256 }, (_, byte) => byte).filter((byte) => !isRefused(byte));
  expect(allowed).toEqual([127]);
  expect(k6Command("reads.ts")).toContain("--blacklist-ip=::/0");
});

describe("the limits of a load test", () => {
  test("each kind of request has a time limit, no failure, and at least one request", () => {
    expect(limitsFor("read", "write")).toEqual({
      dropped_iterations: ["rate<1"],
      "http_req_duration{kind:read}": ["p(95)<300"],
      "http_req_failed{kind:read}": ["rate==0"],
      "http_reqs{kind:read}": ["count>0"],
      "http_req_duration{kind:write}": ["p(95)<500"],
      "http_req_failed{kind:write}": ["rate==0"],
      "http_reqs{kind:write}": ["count>0"],
    });
  });

  test("the load is that of NR-004: 20 per second, 10 at once", () => {
    const { expected } = expectedLoad("60s");
    expect(expected).toMatchObject({ rate: 20, timeUnit: "1s", maxVUs: 10, duration: "60s" });
  });
});
