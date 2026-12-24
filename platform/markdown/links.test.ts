import { describe, expect, test } from "vitest";
import { linkResolver, type RepositoryFile } from "./links";

const COMMIT = "0123456789abcdef0123456789abcdef01234567";
const FILE = { owner: "octo", repo: "app", ref: COMMIT, path: "docs/roadmap.md" };
const BLOB = `https://github.com/octo/app/blob/${COMMIT}`;

const resolve = (href: string, file: Partial<RepositoryFile> = {}) =>
  linkResolver({ ...FILE, ...file })(href);

describe("absolute links", () => {
  test.each([
    ["https://example.com/a?b=c#d", "https://example.com/a?b=c#d"],
    ["http://example.com", "http://example.com/"],
    ["HTTPS://EXAMPLE.com/", "https://example.com/"],
    ["mailto:a@example.com", "mailto:a@example.com"],
  ])("%s is kept", (href, expected) => {
    expect(resolve(href)).toBe(expected);
  });

  test.each([
    "javascript:alert(1)",
    "JaVaScRiPt:alert(1)",
    "\u0001javascript:alert(1)",
    " javascript:alert(1)",
    "java\nscript:alert(1)",
    "java\tscript:alert(1)",
    "data:text/html,x",
    "vbscript:x",
    "file:///etc/passwd",
    "blob:https://example.com/1",
    "ftp://example.com/",
    "hostile-app://open",
    "https://",
    "https://[::1",
    // The part before "@" reads like the host.
    "https://github.com@evil.example/login",
    "https://github.com:x@evil.example/login",
    "https://:x@evil.example/",
    "http://github.com%2Fo%2Fr@evil.example/",
  ])("%j is dropped", (href) => {
    expect(resolve(href)).toBeUndefined();
  });

  test.each([
    "//hostile.example/x",
    "//github.com/octo/app/x",
    "\\\\hostile.example/x",
    "/\\hostile.example/x",
    "\\/hostile.example/x",
    " //hostile.example/x",
    "/\t/hostile.example/x",
    "\n//hostile.example/x",
    "///hostile.example/x",
  ])("protocol-relative %j is dropped", (href) => {
    expect(resolve(href)).toBeUndefined();
  });
});

describe("relative links go to the file on github.com at the synced commit", () => {
  test.each([
    ["setup.md", `${BLOB}/docs/setup.md`],
    ["./setup.md#install", `${BLOB}/docs/setup.md#install`],
    ["../README.md", `${BLOB}/README.md`],
    ["/LICENSE", `${BLOB}/LICENSE`],
    ["#phase-1", `${BLOB}/docs/roadmap.md#phase-1`],
    ["?plain=1", `${BLOB}/docs/roadmap.md?plain=1`],
    ["", `${BLOB}/docs/roadmap.md`],
    ["../../../issues", "https://github.com/octo/app/issues"],
    ["javascript%3Aalert(1)", `${BLOB}/docs/javascript%3Aalert(1)`],
  ])("%j", (href, expected) => {
    expect(resolve(href)).toBe(expected);
  });

  test.each([
    "../../../../../evil/app",
    "/../../../../evil/app",
    "../../../%2e%2e/%2e%2e/evil/app",
    "../../../../app-evil/x",
  ])("%j leaves the repository and is dropped", (href) => {
    expect(resolve(href)).toBeUndefined();
  });

  test("release notes start at the root of the repository", () => {
    expect(resolve("CHANGELOG.md", { ref: "v1.0", path: "" })).toBe(
      "https://github.com/octo/app/blob/v1.0/CHANGELOG.md",
    );
  });

  test("names with special characters stay one part of the path", () => {
    expect(resolve("b.md", { ref: "feature/#1?", path: "a b/ä?#.md" })).toBe(
      "https://github.com/octo/app/blob/feature/%231%3F/a%20b/b.md",
    );
  });

  test.each([
    ...[{ ref: "../../../evil/app" }, { ref: ".." }, { ref: "." }, { ref: "" }],
    ...[{ owner: ".." }, { owner: "" }, { repo: ".." }, { repo: "" }],
  ])("a source that is no file of a repository gives no relative link: %j", (file) => {
    expect(resolve("x.md", file)).toBeUndefined();
    expect(resolve("https://example.com/", file)).toBe("https://example.com/");
  });
});
