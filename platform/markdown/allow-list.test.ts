// @vitest-environment jsdom
import type { Element, ElementContent, Properties, Root } from "hast";
import rehypeSanitize from "rehype-sanitize";
import rehypeStringify from "rehype-stringify";
import { unified } from "unified";
import { describe, expect, test } from "vitest";
import { ALLOWED } from "./allow-list";
import { findings } from "./dom-check";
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
    ...["h1", "h2", "div", "section", "svg", "math", "iframe", "object", "form", "button"],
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

  test("comments, doctypes and raw nodes go", () => {
    const raw = { type: "raw", value: "<script>" } as unknown as Element;
    expect(sanitised({ type: "comment", value: "c" }, { type: "doctype" }, raw)).toBe("");
  });

  test("a part of a table outside a table leaves its text", () => {
    expect(sanitised(element("td"))).toBe("text");
  });
});

test("the rewrite leaves nodes that it does not know to the allow-list", () => {
  const tree: Root = { type: "root", children: [{ type: "comment", value: "c" }] };
  expect(rewrite(FILE)(tree)).toEqual(tree);
});

test.each([
  ["<img src=x onerror=y>", ["<img>", "<img src>", "<img onerror>"]],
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
