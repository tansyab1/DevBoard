// @vitest-environment jsdom
import type { Element, ElementContent, Properties, Root } from "hast";
import rehypeSanitize from "rehype-sanitize";
import rehypeStringify from "rehype-stringify";
import { unified } from "unified";
import { describe, expect, test } from "vitest";
import { ALLOWED } from "./allow-list";
import { pipeline } from "./pipeline";
import { findings, parseHtml } from "./dom-check";
import { rewrite } from "./rewrite";

const FILE = { owner: "octo", repo: "app", ref: "main", path: "README.md" };

function element(tagName: string, properties: Properties = {}, value = "text"): Element {
  const children: ElementContent[] = [{ type: "text", value }];
  return { type: "element", tagName, properties, children };
}

/** The last step alone, as if the steps before it had let everything through. */
function sanitised(...children: Root["children"]): string {
  const steps = unified().use(rehypeSanitize, ALLOWED).use(rehypeStringify).freeze();
  return steps.stringify(steps.runSync({ type: "root", children }));
}

describe("the allow-list alone", () => {
  test.each(["script", "style"])("<%s> goes with its content", (name) => {
    expect(sanitised(element(name))).toBe("");
  });

  test.each([
    ...["h1", "h2", "section", "svg", "math", "iframe", "object", "form", "button"],
    ...["textarea", "select", "template", "noscript", "title", "base", "link", "meta", "details"],
  ])("<%s> goes and leaves its text", (name) => {
    expect(sanitised(element(name))).toBe("text");
  });

  test.each(["img", "input", "video", "embed"])("<%s> goes", (name) => {
    expect(sanitised({ ...element(name), children: [] })).toBe("");
  });

  const LOST: Properties[] = [
    { href: "javascript:alert(1)" },
    { href: "//hostile.example/" },
    { href: "relative.md" },
    { href: "#location" },
    { href: "https:hostile.example" },
    { target: "_top" },
    { rel: ["opener"] },
    { id: "location" },
    { name: "location" },
    { className: ["fixed"] },
    { style: "position: fixed" },
    { onClick: "alert(1)" },
    { ping: ["https://hostile.example/"] },
    { ariaLabel: "Sign in" },
    { tabIndex: 1 },
    { dataX: "1" },
  ];
  test.each(LOST.map((properties) => ({ name: JSON.stringify(properties), properties })))(
    "a link loses $name",
    ({ properties }) => {
      expect(sanitised(element("a", properties))).toMatch(/^<a( (class|rel)(="")?)?>text<\/a>$/);
    },
  );

  const LOST_ELSEWHERE: [string, Properties][] = [
    ["li", { id: "location" }],
    ["li", { className: ["fixed"] }],
    ["span", { className: ["fixed"] }],
    ["span", { ariaHidden: "false" }],
    ["span", { dir: "rtl" }],
    ["span", { id: "user-content-x" }],
    ["p", { id: "user-content-x" }],
  ];
  test.each(LOST_ELSEWHERE)("<%s> loses %j", (name, properties) => {
    const list = { ...element("ul"), children: [element(name, properties)] };
    const output = sanitised(name === "li" ? list : element(name, properties));
    expect(output).toMatch(/^(<ul>)?<(li|span|p)( class="")?>text<\/\2>(<\/ul>)?$/);
    // `class=""` may stay, as it means nothing.
    expect(findings(output.replace(' class=""', ""))).toEqual([]);
  });

  test.each<Properties>([
    {},
    { role: "dialog", tabIndex: 5, ariaLabel: "Sign in" },
    { role: "region", tabIndex: -1, ariaLabel: "table" },
    {
      className: ["fixed"],
      id: "user-content-x",
      style: "position: fixed",
      title: "x",
      dir: "rtl",
    },
    {
      role: "region",
      tabIndex: 0,
      ariaLabel: "Table",
      ariaHidden: "true",
      contentEditable: "true",
    },
  ])("a box has the one form of the box for a table: %j", (properties) => {
    const output = sanitised(element("div", properties)).replace(' class=""', "");
    const { attributes } = parseHtml(output).firstElementChild ?? { attributes: [] };
    expect(Object.fromEntries([...attributes].map(({ name, value }) => [name, value]))).toEqual({
      role: "region",
      tabindex: "0",
      "aria-label": "Table",
    });
  });

  test("the schemes are checked twice, so neither check alone keeps out javascript:", () => {
    const anyHref = { ...ALLOWED, attributes: { a: ["href"] } };
    const steps = unified().use(rehypeSanitize, anyHref).freeze();
    const hrefs = ["javascript:x", "data:x", "https://a.example/", "mailto:a"].map((href) => {
      const tree = steps.runSync({ type: "root", children: [element("a", { href })] });
      return (tree.children[0] as Element).properties.href;
    });
    expect(hrefs).toEqual([undefined, undefined, "https://a.example/", "mailto:a"]);
  });

  test("the last step writes a raw node as text, if one ever came through", () => {
    const raw = { type: "raw", value: "<script>" } as unknown as Element;
    expect(pipeline(FILE).stringify({ type: "root", children: [raw] })).toBe("&#x3C;script>");
  });

  test("comments, doctypes and raw nodes go", () => {
    const raw = { type: "raw", value: "<script>" } as unknown as Element;
    expect(sanitised({ type: "comment", value: "c" }, { type: "doctype" }, raw)).toBe("");
  });

  test.each(["li", "thead", "tbody", "tr", "th", "td"])(
    "<%s> outside its list or table leaves its text",
    (name) => {
      expect(sanitised(element(name))).toBe("text");
    },
  );
});

test("the rewrite leaves nodes that it does not know to the allow-list", () => {
  const tree: Root = { type: "root", children: [{ type: "comment", value: "c" }] };
  expect(rewrite(FILE)(tree)).toEqual(tree);
});

test.each([
  ["<img src=x onerror=y>", ["<img>", "<img src>", "<img onerror>"]],
  [
    '<div role="dialog" tabindex="5" aria-label="Sign in" class="sr-only"><table></table></div>',
    ["role=dialog", "tabindex=5", "aria-label=Sign in", "<div class>"],
  ],
  ["<div><p>a</p></div>", ["a box without a table"]],
  ["<table></table>", ["a table without a box"]],
  ["<svg></svg>", ["<svg>", "foreign <svg>"]],
  ['<a href="javascript:x">a</a>', ["href=javascript:x"]],
  [
    '<a href="#location" id="x" target="_top" rel="opener">a</a>',
    ["href=#location", "id=x", "target=_top", "rel=opener"],
  ],
  ['<span class="fixed" style="x">a</span>', ["class=fixed", "<span style>"]],
  ['<a href="https://a.example/"><b><a href="https://b.example/">b</a></b></a>', ["<b>", "<b>"]],
])("the check of these tests finds what is wrong: %s", (html, expected) => {
  expect(findings(html)).toEqual(expected);
});
