import { describe, expect, test, vi } from "vitest";
import * as yaml from "yaml";
import messages from "@/messages/en.json";
import { keepConfig, MAX_CONFIG_BYTES, settingsOf, warningOf } from "./devboard-config";

vi.mock("yaml", { spy: true });
const NOTHING = { status: null, links: [] };
const URL = "https://a.example";
/** What a text gives after it was stored. */
const read = (text: string) => {
  const stored = keepConfig(text);
  return { settings: settingsOf(stored), warning: warningOf(stored) };
};
const expectWarning = (text: string, warning: object) =>
  expect(read(text)).toEqual({ settings: NOTHING, warning });
const expectSettings = (text: string, settings: object) =>
  expect(read(text)).toEqual({ settings: { ...NOTHING, ...settings }, warning: null });
const custom = (...lines: string[]) => ["links:", "  custom:", ...lines].join("\n");

const VALID = `# DevBoard
status: maintained
links:
  docs: https://docs.example.com/start
  demo: http://demo.example.com
  site: https://example.com
  package: https://www.npmjs.com/package/@demo/app
  custom:
    - label: Status page
      url: https://status.example.com
`;

test("valid file", () => {
  expectSettings(VALID, {
    status: "maintained",
    links: [
      { type: "docs", label: "Docs", url: "https://docs.example.com/start" },
      { type: "demo", label: "Demo", url: "http://demo.example.com" },
      { type: "site", label: "Live site", url: "https://example.com" },
      { type: "package", label: "@demo/app", url: "https://www.npmjs.com/package/@demo/app" },
      { type: "custom", label: "Status page", url: "https://status.example.com" },
    ],
  });
  // They have the same names as those that DevBoard finds itself.
  const { docs, demo, site } = messages.appActions.link;
  expect([docs, demo, site]).toEqual(["Docs", "Demo", "Live site"]);
});

test("nothing of the text is kept beside the settings", () => {
  expect(keepConfig("# secret\nstatus: idea").source).not.toContain("secret");
  expect(keepConfig("status: idea\nsecret: other").source).not.toContain("other");
});

test("file removed", () => {
  expect(settingsOf(undefined)).toEqual(NOTHING);
  expect(warningOf(undefined)).toBeNull();
});

describe("what a valid file can leave out", () => {
  test.each([
    ["an empty file", ""],
    ["only a comment", "# later\n"],
    ["an empty map", "{}"],
    ["no links in the map", "links: {}"],
    ["no own links in the list", "links:\n  custom: []"],
  ])("%s sets nothing", (_, text) => expectSettings(text, {}));

  test.each(["idea", "building", "released", "maintained", "archived"])("the status %s", (status) =>
    expectSettings(`status: ${status}`, { status }),
  );
  test("JSON, a BOM, Windows lines and quotes are YAML too", () => {
    expectSettings('{ "status": "idea" }', { status: "idea" });
    expectSettings("\uFEFFstatus: 'idea'\r\nlinks: {}\r\n", { status: "idea" });
  });
});

describe("the label of a package is its name", () => {
  test.each([
    ["https://www.npmjs.com/package/demo", "demo"],
    ["https://www.npmjs.com/package/@demo/app/", "@demo/app"],
    ["https://www.npmjs.com/package/%40demo%2Fapp", "@demo/app"],
    ["https://pypi.org/project/demo/", "demo"],
    ["https://crates.io/crates/demo", "crates.io"],
    ["https://www.npmjs.com/package/%E0", "www.npmjs.com"],
    ["https://www.npmjs.com/package/%00", "www.npmjs.com"],
    [`https://pypi.org/project/${"x".repeat(81)}/`, "pypi.org"],
    [`https://${"abc.".repeat(24)}example`, `${"abc.".repeat(24)}example`.slice(0, 79) + "…"],
  ])("%s", (url, label) =>
    expectSettings(`links: { package: "${url}" }`, { links: [{ type: "package", label, url }] }),
  );
});

describe("unknown key with its line", () => {
  test.each([
    ["at the top", "status: idea\n\n# x\nstauts: idea", 4, "stauts"],
    ["in the links", "links:\n  blog: https://a.example", 2, "blog"],
    ["in an own link", custom("    - label: A", `      url: ${URL}`, "      icon: x"), 5, "icon"],
    ["a link that DevBoard always finds itself", `links:\n  github: ${URL}`, 2, "github"],
    ["another case", "Status: idea", 1, "Status"],
    ["a number", "1: x", 1, "1"],
    ["an empty one", '"": x', 1, ""],
    ["none", ": x", 1, ""],
    ["of the prototype", "__proto__:\n  status: idea", 1, "__proto__"],
    ["of every object", "constructor: x", 1, "constructor"],
    ["the merge key", "<<: { status: idea }", 1, "<<"],
  ])("%s", (_, text, line, key) => expectWarning(text, { code: "unknown_key", line, key }));

  test("the first mistake is the one that is named", () => {
    expectWarning("status: idea\nfirst: 1\nsecond: 1", {
      code: "unknown_key",
      line: 2,
      key: "first",
    });
    expectWarning("status: no\nfirst: 1", { code: "invalid_status", line: 1 });
    expectWarning("first: 1\nstatus: no", { code: "unknown_key", line: 1, key: "first" });
  });

  test("a key cannot change how the warning is read, nor fill the page", () => {
    const keyOf = (key: string) => {
      const { warning } = read(`"${key}": 1`);
      return warning?.code === "unknown_key" ? warning.key : null;
    };
    expect(keyOf("a\\u202Eb\\u0007c\\nd\\u2066e\\u200F")).toBe("a�b�c�d�e�");
    expect(keyOf("\\uD800x")).toBe("�x");
    expect(keyOf("\\u0000")).toBe("�");
    expect(keyOf("x".repeat(80))).toBe("x".repeat(80));
    expect(keyOf("😀".repeat(81))).toBe("😀".repeat(79) + "…");
    expect(keyOf("ключ")).toBe("ключ");
  });
});

describe("a status that is not one of the five", () => {
  test.each(["done", "Maintained", "", "null", "1", "[idea]", "{ idea: 1 }", "idea building"])(
    "%j",
    (status) => expectWarning(`links: {}\nstatus: ${status}`, { code: "invalid_status", line: 2 }),
  );
});

describe("a link that is no web address", () => {
  test.each([
    "javascript:alert(1)",
    "JaVaScRiPt:alert(1)",
    '" javascript:alert(1)"',
    '"java\\nscript:alert(1)"',
    "data:text/html,x",
    "vbscript:x",
    "file:///etc/passwd",
    "ftp://a.example",
    "mailto:a@a.example",
    "//a.example",
    "/docs",
    "a.example",
    "https://",
    "https:/logout",
    "https:api/v1/x",
    '"https:\\\\\\\\a.example"',
    "https:///a.example",
    "1",
    "[]",
    "",
    '"https://a.example/\\u202Egnp.exe"',
    '"https://a.example/a b"',
    '"https://a.example/\\u0000"',
    '"https://a.example/\\uD800"',
    `https://a.example/${"x".repeat(2_031)}`,
  ])("%j", (url) => {
    const warning = { code: "invalid_link" };
    expectWarning(`links:\n  docs: ${url}`, { ...warning, line: 2 });
    expectWarning(custom("    - label: A", `      url: ${url}`), { ...warning, line: 4 });
  });

  test("an address of 2,048 characters is a link", () => {
    const url = `${URL}/${"x".repeat(2_030)}`;
    expect(url).toHaveLength(2_048);
    expectSettings(`links: { docs: "${url}" }`, { links: [{ type: "docs", label: "Docs", url }] });
  });
});

test("keys without a value", () => {
  expectWarning("{\nstatus }", { code: "invalid_status", line: 2 });
  expectWarning("links: {\n docs }", { code: "invalid_link", line: 2 });
});

describe("own links", () => {
  const own = (label: string, url = URL) => [`    - label: ${label}`, `      url: ${url}`];

  test("several, and with emoji of more than one character", () => {
    const label = "👩‍💻 Blog";
    expectSettings(custom(...own(label), ...own("x".repeat(80), `${URL}/2`)), {
      links: [
        { type: "custom", label, url: URL },
        { type: "custom", label: "x".repeat(80), url: `${URL}/2` },
      ],
    });
  });

  test.each([
    ["no label", custom(`    - url: ${URL}`), 3],
    ["no address", custom("    - label: A"), 3],
    ["an empty label", custom(...own('" "')), 3],
    ["a label over 80 characters", custom(...own("x".repeat(81))), 3],
    ["a label that is a number", custom(...own("1")), 3],
    ["a label that turns the text around", custom(...own('"a\\u202Eb"')), 3],
    ["a label with half a character", custom(...own('"\\uD800"')), 3],
    ["a label with a zero byte", custom(...own('"\\u0000"')), 3],
    ["nothing to see in the label", custom(...own('"\\u200B\\u2060"')), 3],
    ["a letter of a script that shows nothing", custom(...own('"\\u3164"')), 3],
    ["a mark for notes alone", custom(...own('"\\uFFF9"')), 3],
    ["an empty pattern of Braille alone", custom(...own('"\\u2800"')), 3],
    ["a joiner alone", custom(...own('"\\u200D\\uFE0F"')), 3],
    ["the same address twice", custom(...own("A"), ...own("B")), 5],
    ["no list", "links:\n  custom:\n    label: A", 3],
    ["a text in the list", custom("    - https://a.example"), 3],
    ["nothing in the list", custom("    -"), 3],
    ["nothing for the list", "links:\n  custom:", 2],
    ["nothing for the links", "status: idea\nlinks:", 2],
    ["a list of links", "links:\n  - docs", 2],
  ])("%s", (_, text, line) => expectWarning(text, { code: "failed", line }));

  test("20 are the most", () => {
    const many = (count: number) =>
      custom(...Array.from({ length: count }, (_, index) => own("A", `${URL}/${index}`)).flat());
    expect(read(many(20)).settings.links).toHaveLength(20);
    expectWarning(many(21), { code: "failed", line: 43 });
  });
});

describe("one test per unsafe content", () => {
  test.each([
    ["a custom tag", "links: {}\nstatus: !evil idea", 2],
    ["a tag for a function", "status: !!js/function 'x'", 1],
    ["a tag beside a wrong value", "status: !evil no", 1],
    ["a tag that is defined in the file", "%TAG ! tag:evil,2000:\n---\nstatus: !x idea", 3],
    ["an alias", "links:\n  docs: &a https://a.example\n  demo: *a", 3],
    ["an alias for a key", "&a status: idea\n*a : 1", 2],
    ["an alias without an anchor", "status: *a", 1],
    ["a key that is given twice", "status: idea\nstatus: idea", 2],
    ["a link that is given twice", `links:\n  docs: ${URL}\n  docs: ${URL}`, 3],
    ["a label that is given twice", custom("    - label: A", "      label: B"), 4],
    ["a key that is given twice in one line", `{ "status": idea,\n 'status': idea }`, 2],
    ["two documents", "status: idea\n---\nstatus: idea", 2],
    ["a list", "- status", 1],
    ["a text", "status", 1],
    ["a map as a key", "? { a: 1 }\n: 2", 1],
    ["no YAML", "links: {}\nstatus: [idea", 2],
    ["a tab in front", "links:\n\tdocs: x", 2],
  ])("%s", (_, text, line) => expectWarning(text, { code: "failed", line }));

  test("a tag that is part of YAML is no custom tag", () =>
    expectSettings("status: !!str idea", { status: "idea" }));

  test("an old version of YAML brings no other types", () =>
    expectWarning("%YAML 1.1\n---\n<<: { status: idea }", {
      code: "unknown_key",
      line: 3,
      key: "<<",
    }));

  test("an alias bomb is not unpacked", () => {
    const levels = Array.from({ length: 30 }, (_, i) => `a${i + 1}: &a${i + 1} [*a${i}, *a${i}]`);
    expect(read(["a0: &a0 [x]", ...levels].join("\n")).settings).toEqual(NOTHING);
  });

  test.each([
    ["10,000 nested lists", "[".repeat(10_000) + "]".repeat(10_000)],
    ["lists as deep as the limit allows", "[".repeat(MAX_CONFIG_BYTES)],
    ["maps as deep as the limit allows", "{a: ".repeat(MAX_CONFIG_BYTES / 4)],
    ["lines that go in and in", "- ".repeat(MAX_CONFIG_BYTES / 2)],
    ["deep lists behind a key", `x: ${"[".repeat(10_000)}`],
    ["as many keys as fit", Array.from({ length: 6_000 }, (_, i) => `k${i}: 1`).join("\n")],
    ["one key again and again", "a: 1\n".repeat(13_000)],
    ["an alias again and again", `a: &a 1\nb: [${"*a,".repeat(21_000)}]`],
    ["a slow pattern", `status: ${"1".repeat(65_000)}x`],
  ])("%s give a warning within 5 seconds", (_, text) => {
    const start = performance.now();
    expect(text.length).toBeLessThanOrEqual(MAX_CONFIG_BYTES);
    const { settings, warning } = read(text);
    expect(performance.now() - start).toBeLessThan(5_000);
    expect(settings).toEqual(NOTHING);
    expect(warning).not.toBeNull();
  });

  test("a parser that gives up on a text is no failure of the sync", () => {
    vi.mocked(yaml.parseDocument).mockImplementationOnce(() => {
      throw new RangeError("Maximum call stack size exceeded");
    });
    expectWarning("status: idea", { code: "failed" });
  });

  test("many short keys do not hold up the worker", () => {
    // The check of the parser compares each key with all others.
    const keys = Array.from({ length: 12_000 }, (_, index) => index.toString(36)).join(",");
    const parse = vi.mocked(yaml.parseDocument);
    parse.mockClear();
    expectWarning(`{${keys}}`, { code: "unknown_key", line: 1, key: "0" });
    expect(parse.mock.lastCall?.[1]).toMatchObject({ uniqueKeys: false });
  });

  test("a text over the limit of 64 KB is not parsed", () => {
    const text = "status: idea\n#";
    expectSettings(text.padEnd(MAX_CONFIG_BYTES, "x"), { status: "idea" });
    vi.mocked(yaml.parseDocument).mockClear();
    expectWarning(text.padEnd(MAX_CONFIG_BYTES + 1, "x"), { code: "failed" });
    expectWarning(text.padEnd(MAX_CONFIG_BYTES - 10, "é"), { code: "failed" });
    expect(yaml.parseDocument).not.toHaveBeenCalled();
  });
});

describe("what is stored", () => {
  test.each([
    ["over 1 MB", "too_large", { code: "too_large" }],
    ["a binary file, a link to a file or a failed download", "failed", { code: "failed" }],
  ])("%s has no text", (_, warningCode, warning) => {
    const stored = { source: null, warningCode };
    expect(warningOf(stored)).toEqual(warning);
    expect(settingsOf(stored)).toEqual(NOTHING);
  });

  test("a file with a mistake sets nothing, whatever is stored", () => {
    const { source } = keepConfig("status: idea");
    expect(settingsOf({ source, warningCode: "failed" })).toEqual(NOTHING);
  });

  test("a text that this version did not write sets nothing, and breaks nothing", () => {
    for (const source of ["status: idea", "null", '{"status":"done","links":[]}', "[]"])
      expect(settingsOf({ source, warningCode: null })).toEqual(NOTHING);
    expect(warningOf({ source: "{", warningCode: "failed" })).toEqual({ code: "failed" });
    expect(warningOf({ source: "{}", warningCode: "unknown_key" })).toEqual({ code: "failed" });
    expect(warningOf({ source: null, warningCode: "other" })).toEqual({ code: "failed" });
  });
});
