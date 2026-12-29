import { describe, expect, test } from "vitest";
import { detectPackages, hasValidName } from "./detect";

const npm = (value: unknown) => ({ path: "package.json", source: JSON.stringify(value) });
const pypi = (name: unknown) => ({
  path: "pyproject.toml",
  source: JSON.stringify({ project: { name } }),
});

// One test for each row of the table in R-022.
describe("detection", () => {
  test("`package.json` with a name gives an npm package", () => {
    expect(detectPackages([npm({ name: "@demo/kit" })])).toEqual([
      { registry: "npm", name: "@demo/kit" },
    ]);
    expect(detectPackages([npm({ name: "demo", private: false })])).toHaveLength(1);
  });

  test("`package.json` with `private: true` gives no npm package", () => {
    expect(detectPackages([npm({ name: "demo", private: true })])).toEqual([]);
  });

  test("`pyproject.toml` with `[project].name` gives a PyPI package", () => {
    expect(detectPackages([pypi("Demo_Kit")])).toEqual([{ registry: "pypi", name: "Demo_Kit" }]);
  });

  test("both files give both packages, and `private` is about npm alone", () => {
    const python = { registry: "pypi", name: "demo" };
    expect(detectPackages([pypi("demo"), npm({ name: "demo" })])).toEqual([
      { registry: "npm", name: "demo" },
      python,
    ]);
    expect(detectPackages([npm({ name: "demo", private: true }), pypi("demo")])).toEqual([python]);
  });

  test("a name that breaks the registry's name rules gives no package", () => {
    expect(detectPackages([npm({ name: "Not A Name" }), pypi("not a name")])).toEqual([]);
  });
});

test.each([
  ["no files", []],
  ["other files", [{ path: "README.md", source: "demo" }]],
  [
    "files that could not be read",
    ["package.json", "pyproject.toml"].map((path) => ({ path, source: null })),
  ],
  ["files without a name", [npm({}), { path: "pyproject.toml", source: "{}" }, pypi(undefined)]],
  ["a text that is no JSON", [{ path: "pyproject.toml", source: '[project]\nname = "demo"' }]],
  ["values of another type", [npm({ name: 1 }), pypi(["demo"])]],
])("%s give no package", (_, files) => {
  expect(detectPackages(files)).toEqual([]);
});

describe("the name rules", () => {
  const isNpm = (name: string) => hasValidName({ registry: "npm", name });
  const isPypi = (name: string) => hasValidName({ registry: "pypi", name });

  test.each([
    "a",
    "JSONStream",
    "aB",
    "X".repeat(214),
    "7zip-min",
    "lodash.merge",
    "a_b-c.d",
    "@demo/kit",
    "@demo/_x",
    "x".repeat(214),
  ])("npm can have %s", (name) => expect(isNpm(name)).toBe(true));

  test.each([
    "",
    "@Demo/kit",
    "@demo/Kit",
    "@demo/kiT",
    "Demo kit",
    "\u212A",
    "Node_Modules",
    ".demo",
    "_demo",
    "-",
    "-/all",
    "demo/kit",
    "@demo",
    "@demo/",
    "@/kit",
    "@demo/kit/x",
    "@demo/..",
    "@../kit",
    "..",
    "a b",
    "demo ",
    "demo\n",
    "a?b",
    "a#b",
    "a%2fb",
    "a\\b",
    "a:b",
    "a!b",
    "a~b",
    "é",
    "node_modules",
    "favicon.ico",
    "x".repeat(215),
    `@demo/${"x".repeat(209)}`,
    "https://example.com/x",
  ])("npm cannot have %j", (name) => expect(isNpm(name)).toBe(false));

  test.each([
    "a",
    "7",
    "Demo_Kit",
    "zope.interface",
    "a--b",
    "A.b-C_d",
    "node_modules",
    "x".repeat(214),
  ])("PyPI can have %s", (name) => expect(isPypi(name)).toBe(true));

  test.each([
    "",
    "-a",
    "a-",
    ".",
    "..",
    "_a",
    "a_",
    "a b",
    "a\n",
    "a/b",
    "@a/b",
    "a?b",
    "a%2fb",
    "é",
    "\u212A", // The Kelvin sign equals `k` if case is ignored.
    "x".repeat(215),
  ])("PyPI cannot have %j", (name) => expect(isPypi(name)).toBe(false));

  test("a hostile name of 1 MB is checked at once", () => {
    const start = performance.now();
    expect(isNpm(`@a/${"a".repeat(1_000_000)}!`)).toBe(false);
    expect(isPypi(`${"a-".repeat(500_000)}!`)).toBe(false);
    expect(performance.now() - start).toBeLessThan(500);
  });
});
