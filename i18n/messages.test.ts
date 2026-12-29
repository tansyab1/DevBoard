import { readFileSync } from "node:fs";
import { createTranslator, useTranslations } from "next-intl";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import ts from "typescript";
import { describe, expect, it, vi } from "vitest";
import { parse } from "yaml";
import RootLayout, { metadata } from "@/app/layout";
import messages from "@/messages/en.json";
import { CATALOGUE } from "./catalogue";
import { ClientMessages } from "./client-messages";
import { FORMATS, LOCALE } from "./config";
import { NOT_INTERFACE_TEXT, requirementTexts, SHOWN_AS_PART } from "./requirement-texts.fixture";

vi.mock("next/headers", () => ({
  cookies: () => Promise.resolve(new Map()),
  headers: () => Promise.resolve(new Headers()),
}));

interface Tree {
  readonly [key: string]: string | Tree;
}
type Values = Record<string, number | ((text: string) => string)>;

const read = (path: string) => readFileSync(new URL(path, import.meta.url), "utf8");

const flatten = (tree: Tree, prefix = ""): [key: string, message: string][] =>
  Object.entries(tree).flatMap(([name, value]) =>
    typeof value === "string"
      ? [[prefix + name, value] as [string, string]]
      : flatten(value, `${prefix}${name}.`),
  );

const ALL = flatten(messages);

const t = createTranslator({
  locale: LOCALE,
  messages: CATALOGUE,
  formats: FORMATS,
  timeZone: "Asia/Ho_Chi_Minh",
  onError(error) {
    throw error;
  },
});
/** The same translator for keys that come from data and therefore have no types. */
const formatAny = (key: string, values: Values) =>
  (t as unknown as { markup(key: string, values: Values): string }).markup(key, values);

const MISSING_ARGUMENT = /variable "(\w+)" was not provided/;
const NOT_A_FUNCTION = /Value for "(\w+)" must be of type function/;

/** Formats a message, and adds each argument that the formatter asks for. */
function formatWithItsArguments(
  key: string,
  amount: number,
  values: Values = {},
): [string, Values] {
  try {
    return [formatAny(key, values), values];
  } catch (error) {
    const text = String(error);
    const missing = MISSING_ARGUMENT.exec(text)?.[1];
    if (missing && !(missing in values))
      return formatWithItsArguments(key, amount, { ...values, [missing]: amount });
    const tag = NOT_A_FUNCTION.exec(text)?.[1];
    if (tag && typeof values[tag] !== "function")
      return formatWithItsArguments(key, amount, { ...values, [tag]: (part) => part });
    throw error;
  }
}

/** Names that one JSON object has twice. `JSON.parse` would keep the last one without a word. */
function duplicateKeys(source: string): string[] {
  const duplicates: string[] = [];
  const file = ts.parseJsonText("en.json", source);
  const visit = (node: ts.Node): void => {
    if (ts.isObjectLiteralExpression(node)) {
      const names = node.properties.map((property) => property.name?.getText(file) ?? "");
      duplicates.push(...names.filter((name, index) => names.indexOf(name) !== index));
    }
    ts.forEachChild(node, visit);
  };
  visit(file);
  return duplicates;
}

describe("message catalogue", () => {
  it("every quoted string of requirements.md is in the catalogue", () => {
    const requirements = read("../specs/requirements.md");
    const quoted = new Set(
      requirements
        .slice(requirements.indexOf("### R-001"))
        .split("\n")
        .filter((line) => !/^\s*(Scenario|#)/.test(line))
        .flatMap((line) => [...line.matchAll(/"([^"]+)"/g)].map((match) => match[1] ?? "")),
    );
    const shown = new Set([...ALL.map(([, message]) => message), ...requirementTexts(t)]);
    const parts = Object.entries(SHOWN_AS_PART);

    const missing = [...quoted].filter(
      (text) => !shown.has(text) && !(text in SHOWN_AS_PART) && !(text in NOT_INTERFACE_TEXT),
    );
    const wrongParts = parts.filter(([part, whole]) => !shown.has(whole) || !whole.includes(part));
    const outdated = [...Object.keys(SHOWN_AS_PART), ...Object.keys(NOT_INTERFACE_TEXT)].filter(
      (text) => !quoted.has(text) || shown.has(text),
    );

    expect(quoted.size).toBeGreaterThan(150);
    expect({ missing, wrongParts, outdated }).toEqual({
      missing: [],
      wrongParts: [],
      outdated: [],
    });
  });

  it("each empty state with a heading has a heading of at most 50 characters and a body", () => {
    const empty = ALL.filter(([key]) => /(^|\.)empty(\.|$)/.test(key));
    const texts = new Map(empty);
    const states = empty.flatMap(([key]) => (key.endsWith(".heading") ? [key.slice(0, -8)] : []));

    expect(states.sort()).toEqual([
      "appDetail.community.empty",
      "appDetail.journeys.empty",
      "appDetail.releases.empty",
      "appDetail.roadmap.empty",
      "inbox.empty",
      "onboarding.scope.empty",
      "overview.empty",
      "syncCenter.empty",
    ]);
    for (const state of states) {
      const heading = texts.get(`${state}.heading`) ?? "";
      expect(heading.length, state).toBeLessThanOrEqual(50);
      expect(heading, state).not.toMatch(/\.$/);
      expect(texts.get(`${state}.body`), state).toMatch(/\.$/);
    }
    // A text without a second sentence stays a plain line inside its panel (ux-spec.md section 6).
    expect(empty.filter(([key]) => key.endsWith(".empty"))).toEqual([
      ["appDetail.trends.empty", "No history yet"],
      ["responseTime.empty", "No community issues or PRs were answered in this period."],
    ]);
  });

  it("each reason why a file or release notes are not shown has a text", () => {
    const file = "docs/roadmap.md";
    const { roadmap, releases } = messages.appDetail;

    expect([
      t("appDetail.roadmap.tooLarge", { file }),
      t("appDetail.roadmap.tooSlow", { file }),
      t("appDetail.roadmap.failed", { file }),
    ]).toEqual([
      "docs/roadmap.md wasn't read: it is larger than 1 MB.",
      "docs/roadmap.md wasn't read: it took too long to process.",
      "docs/roadmap.md wasn't read: it couldn't be processed.",
    ]);
    expect([releases.notesTooLarge, releases.notesTooSlow, releases.notesFailed]).toEqual([
      "The release notes aren't shown: they are larger than 1 MB.",
      "The release notes aren't shown: they took too long to process.",
      "The release notes aren't shown: they couldn't be processed.",
    ]);
    expect(roadmap).not.toHaveProperty("source");
  });

  it("every message formats with its arguments", () => {
    expect(ALL.length).toBeGreaterThan(0);

    for (const [key] of ALL) {
      const [text, values] = formatWithItsArguments(key, 2);

      expect(text, key).not.toMatch(/[{}]|undefined|NaN|Invalid Date/);
      for (const name of Object.keys(values)) {
        const others = Object.fromEntries(
          Object.entries(values).filter(([other]) => other !== name),
        );
        expect(() => formatAny(key, others), `${key} without ${name}`).toThrow();
      }
    }
  });

  it("every date, time and number has a format that exists", () => {
    const names = ALL.flatMap(([, message]) =>
      [...message.matchAll(/\{\w+, (date|time|number)(?:, ([^}]+))?\}/g)].map(
        ([, type, format]) => `${type} ${format ?? ""}`,
      ),
    );
    const dates = Object.keys(FORMATS.dateTime).flatMap((name) => [`date ${name}`, `time ${name}`]);

    expect(names).toContain("date moment");
    expect([...new Set(names)].filter((name) => !dates.includes(name)).sort()).toEqual([
      "number ",
      "number percent",
    ]);
  });

  it("no key is empty or duplicated", () => {
    expect(ALL.filter(([, message]) => message.trim() !== message || !message)).toEqual([]);
    expect(duplicateKeys(read("../messages/en.json"))).toEqual([]);
    expect(duplicateKeys('{"a": {"b": "1", "b": "2"}}')).toEqual(['"b"']);
  });

  it("plural forms for 0, 1 and 2", () => {
    const strip = (count: number) => [
      t("overview.strip.needAttention", { count }),
      t("overview.strip.prsAwaiting", { count }),
      t("overview.strip.unansweredIssues", { count }),
      t("overview.strip.syncErrors", { count }),
    ];
    const failures = (count: number) => t("inbox.appsFailed", { count });

    expect(strip(0)).toEqual([
      "0 apps need attention",
      "0 PRs awaiting review",
      "0 unanswered issues",
      "0 sync errors",
    ]);
    expect(strip(1)).toEqual([
      "1 app needs attention",
      "1 PR awaiting review",
      "1 unanswered issue",
      "1 sync error",
    ]);
    expect(strip(2)).toEqual([
      "2 apps need attention",
      "2 PRs awaiting review",
      "2 unanswered issues",
      "2 sync errors",
    ]);
    expect([0, 1, 2].map((count) => t("palette.resultCount", { count }))).toEqual([
      "No results",
      "1 result",
      "2 results",
    ]);
    expect(failures(1)).toBe("1 app failed to sync, so its items may be out of date.");
    expect(failures(2)).toBe("2 apps failed to sync, so their items may be out of date.");
  });

  it("every plural has a form for one and for other numbers", () => {
    const plurals = ALL.filter(([, message]) => message.includes(", plural,"));

    expect(plurals.length).toBeGreaterThan(0);
    for (const [key, message] of plurals) {
      const count = (pattern: RegExp) => message.match(pattern)?.length ?? 0;
      const forms = [count(/\bone \{/g), count(/\bother \{/g)];
      const amounts = count(/, plural,/g);
      expect(forms, key).toEqual([amounts, amounts + count(/, select,/g)]);
    }
  });

  it("each code of the API has a text", () => {
    const { schemas } = (parse(read("../specs/api/openapi.yaml")) as { components: Api })
      .components;
    const enumAt = (...path: string[]) =>
      path.reduce<Api>((node, name) => node[name] as Api, schemas as Api)
        .enum as unknown as string[];
    const connection = ["GithubConnection", "properties"];

    expect(Object.keys(messages.problem)).toEqual(enumAt("Problem", "properties", "code"));
    expect(Object.keys(messages.sync.reason)).toEqual(enumAt("SyncErrorCode"));
    expect(Object.keys(messages.status)).toEqual(enumAt("AppStatus"));
    expect(Object.keys(messages.settings.account.status)).toEqual(enumAt(...connection, "status"));
    expect(Object.keys(messages.onboarding.connect.permissions)).toEqual(
      enumAt(...connection, "permissions", "items", "properties", "name"),
    );
    expect(Object.keys(messages.attention.rules)).toEqual(
      enumAt("AttentionBreakdown", "properties", "lines", "items", "properties", "rule"),
    );
    // A custom link brings its own label.
    expect([...Object.keys(messages.appActions.link), "custom"]).toEqual(
      enumAt("Link", "properties", "type"),
    );
  });

  it("no text uses an exclamation mark or calls an app a project", () => {
    expect(ALL.filter(([, message]) => /!|\bprojects?\b/i.test(message))).toEqual([]);
  });

  it("the types follow the catalogue (run Vitest with --update after a change)", async () => {
    const types = `// Generated from messages/en.json by i18n/messages.test.ts. Do not edit.\nexport type Messages = ${JSON.stringify(messages, null, 2)};\n`;

    await expect(types).toMatchFileSnapshot("./messages.gen.ts");
  });

  it("the type check refuses an unknown key and a wrong argument", () => {
    const wrong = [
      // @ts-expect-error -- this key does not exist
      () => t("overview.unknown"),
      // @ts-expect-error -- the argument is missing
      () => t("overview.appCount"),
      // @ts-expect-error -- a count is a number
      () => t("overview.appCount", { count: "2" }),
      // @ts-expect-error -- a time is a Date
      () => t("time.moment", { at: "2026-12-23T13:02:00Z" }),
    ];

    expect(wrong).toHaveLength(4);
  });
});

describe("messages on a page", () => {
  const SignInPanel = () => createElement("h1", null, useTranslations("signIn")("heading"));
  const Shell = () => createElement("h1", null, useTranslations("shell")("overview"));
  const page = async (content: () => ReturnType<typeof SignInPanel>) =>
    renderToStaticMarkup(
      await RootLayout({
        children: createElement(ClientMessages, { namespaces: ["signIn"] }, createElement(content)),
      }),
    );

  it("a rendered page shows a text of the catalogue", async () => {
    expect(await page(SignInPanel)).toContain("<h1>Your whole portfolio, synced from git.</h1>");
    expect(metadata.title).toEqual({ default: "DevBoard", template: "%s · DevBoard" });
  });

  it("a page gives the browser only the namespaces that it names", async () => {
    const log = vi.spyOn(console, "error").mockImplementation(() => undefined);

    expect(await page(Shell)).toContain("<h1>shell.overview</h1>");
    expect(String(log.mock.calls[0]?.[0])).toContain("MISSING_MESSAGE");
  });
});

interface Api {
  readonly [name: string]: Api;
}
