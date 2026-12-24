import { readdirSync } from "node:fs";

/** Not a load test, but the data for them. */
const FIXTURE = "fixture.ts";
const LOAD_TEST = /^(?!.*\.(test|d)\.ts$).+\.ts$/;

/** The load tests of a folder, or only those of `wanted`. */
export function loadFilesIn(folder: string, wanted: readonly string[] = []): string[] {
  const files = readdirSync(folder, { withFileTypes: true })
    .filter((entry) => entry.isFile() && LOAD_TEST.test(entry.name) && entry.name !== FIXTURE)
    .map(({ name }) => name)
    .sort();
  const unknown = wanted.filter((name) => !files.includes(name));
  if (unknown.length > 0) throw new Error(`tests/load/ has no load test ${unknown.join(", ")}.`);
  if (files.length === 0)
    throw new Error("tests/load/ has no load test yet, so nothing is measured.");
  return wanted.length > 0 ? [...wanted] : files;
}

const INSTANCE = /^\/\/ @instance (.*)$/m;

/** What a load test starts with: the load fixture, or nothing if it has the line `// @instance empty`. */
export function instanceOf(source: string): "empty" | "fixture" {
  const [, instance = "fixture"] = INSTANCE.exec(source) ?? [];
  if (instance !== "empty" && instance !== "fixture") {
    throw new Error(`"@instance ${instance}" is neither "empty" nor "fixture".`);
  }
  return instance;
}

/** Every address except 127.0.0.0/8. */
const OUTSIDE = [
  ...["0.0.0.0/2", "64.0.0.0/3", "96.0.0.0/4", "112.0.0.0/5", "120.0.0.0/6", "124.0.0.0/7"],
  ...["126.0.0.0/8", "128.0.0.0/1", "::/0"],
];

/**
 * The arguments for the k6 container. DevBoard limits the requests of one address, so each virtual user has
 * an address of its own. Options here win over those of the load test.
 */
export const k6Command = (file: string): string[] => [
  "run",
  "--quiet",
  "--no-color",
  "--local-ips=127.0.0.2-127.0.0.250",
  ...OUTSIDE.map((range) => `--blacklist-ip=${range}`),
  `/load/${file}`,
];
