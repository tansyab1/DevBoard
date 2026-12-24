// @vitest-environment jsdom
import { readdirSync, readFileSync } from "node:fs";
import { describe, expect, test } from "vitest";
import { findings, parseHtml, simpleDom, simpleHast } from "./dom-check";
import { MAX_SOURCE_BYTES, renderMarkdown } from "./index";
import { MAX_HTML_BYTES, render, toTree } from "./pipeline";
import { LIMITS, renderInThread } from "./thread";

const COMMIT = "0123456789abcdef0123456789abcdef01234567";
const FILE = { owner: "octo", repo: "app", ref: COMMIT, path: "docs/roadmap.md" };
const BLOB = `https://github.com/octo/app/blob/${COMMIT}`;
const SITE = '<span class="sr-only"> (opens external site)</span>';
const GITHUB = '<span class="sr-only"> (opens GitHub)</span>';
const NEW_TAB = 'target="_blank" rel="noopener noreferrer"';
const SECOND = 1_000;

const FIXTURES = `${import.meta.dirname}/fixtures/xss`;
const XSS_FILES = readdirSync(FIXTURES);
const fixture = (name: string) => readFileSync(`${FIXTURES}/${name}`, "utf8");

function html(markdown: string): string {
  const result = render(markdown, FILE);
  if (!result.ok) throw new Error(result.code);
  return result.html;
}

/** Nothing outside the allow-list, and a browser reads the same tree as the one that was cleaned. */
function expectSafe(markdown: string): void {
  const output = html(markdown);
  expect(findings(output)).toEqual([]);
  const parsed = parseHtml(output);
  expect(simpleDom(parsed)).toEqual(simpleHast(toTree(markdown, FILE)));
  const again = document.createElement("div");
  again.append(parsed.cloneNode(true));
  expect(parseHtml(again.innerHTML).isEqualNode(parsed)).toBe(true);
}

describe("the XSS set", () => {
  test("is there", () => {
    expect(XSS_FILES).toHaveLength(8);
  });

  test.each(XSS_FILES)("%s leaves no script, handler or style", (name) => {
    expect(html(fixture(name))).not.toBe("");
    expectSafe(fixture(name));
  });

  test.each(XSS_FILES)("%s is safe inside a list, a quote and a table cell", (name) => {
    const lines = fixture(name).split("\n");
    expectSafe(lines.map((line) => `> - ${line}`).join("\n"));
    expectSafe(`| a |\n| - |\n${lines.map((line) => `| ${line} |`).join("\n")}`);
  });
});

describe("links", () => {
  test("open in a new tab, without access to this one, and say so", () => {
    expect(html("[a](https://example.com/)")).toBe(
      `<p><a href="https://example.com/" ${NEW_TAB}>a${SITE}</a></p>`,
    );
    expect(html("[a](https://github.com/x)")).toContain(`>a${GITHUB}</a>`);
    expect(html("[a](https://github.com.evil.example/x)")).toContain(`>a${SITE}</a>`);
    expect(html("[a](mailto:a@example.com)")).toBe(
      `<p><a href="mailto:a@example.com" ${NEW_TAB}>a</a></p>`,
    );
  });

  test("relative links go to the file on GitHub at the synced commit", () => {
    expect(html("[a](setup.md)")).toContain(`href="${BLOB}/docs/setup.md"`);
    expect(html("[a](#phase-1)")).toContain(`href="${BLOB}/docs/roadmap.md#phase-1"`);
  });

  test("javascript:, data: and protocol-relative links are dropped", () => {
    for (const href of ["javascript:alert(1)", "data:text/html,x", "//hostile.example/x"]) {
      expect(html(`[*text*](${href})`)).toBe("<p><em>text</em></p>");
    }
  });

  test("a title is dropped", () => {
    expect(html('[a](https://example.com/ "title")')).not.toContain("title");
  });

  test("a link is never inside a link", () => {
    const output = html("[a [^1] b](https://example.com/)\n\n[^1]: note");
    expect(parseHtml(output).querySelector("a a")).toBeNull();
    expect(output).toContain(`a <sup>1</sup> b${SITE}</a>`);
  });
});

describe("images", () => {
  test("images become links", () => {
    expect(html("![A chart](https://example.com/a.png)")).toBe(
      `<p><a href="https://example.com/a.png" ${NEW_TAB}>Image: A chart (opens external site)</a></p>`,
    );
  });

  test("an image without a text still has a name", () => {
    expect(html("![](a.png)")).toBe(
      `<p><a href="${BLOB}/docs/a.png" ${NEW_TAB}>Image (opens external site)</a></p>`,
    );
  });

  test("an image with a dropped address stays as text", () => {
    expect(html("![A chart](javascript:alert(1))")).toBe("<p>Image: A chart</p>");
    expect(html("![](data:image/png,x)")).toBe("<p>Image</p>");
  });

  test("an image inside a link becomes the text of that link", () => {
    expect(html("[![Build](https://example.com/a.svg)](https://example.com/ci)")).toBe(
      `<p><a href="https://example.com/ci" ${NEW_TAB}>Image: Build${SITE}</a></p>`,
    );
  });

  test("an image inside a dropped link keeps its own link", () => {
    expect(html("[![Build](https://example.com/a.svg)](javascript:x)")).toBe(
      `<p><a href="https://example.com/a.svg" ${NEW_TAB}>Image: Build (opens external site)</a></p>`,
    );
  });
});

describe("headings are demoted", () => {
  test.each([
    ["# a\n## b\n### c\n#### d\n##### e\n###### f", ["h3", "h4", "h5", "h6", "h6", "h6"]],
    ["## a\n### b", ["h3", "h4"]],
    ["### a\n# b", ["h5", "h3"]],
    ["> ## a", ["h3"]],
    ["text", []],
  ])("%j", (markdown, expected) => {
    const headings = parseHtml(html(markdown)).querySelectorAll("h1,h2,h3,h4,h5,h6");
    expect([...headings].map((heading) => heading.localName)).toEqual(expected);
  });
});

describe("other content", () => {
  test("a task list says what is done, without a form field", () => {
    expect(html("- [x] a\n- [ ] b")).toBe(
      [
        "<ul>",
        '<li><span class="sr-only">Done:</span><span aria-hidden="true">☑</span> a</li>',
        '<li><span class="sr-only">To do:</span><span aria-hidden="true">☐</span> b</li>',
        "</ul>",
      ].join("\n"),
    );
  });

  test("tables, code, quotes and lists stay", () => {
    expect(html("| a |\n| :-: |\n| b |")).toBe(
      "<table>\n<thead>\n<tr>\n<th>a</th>\n</tr>\n</thead>\n<tbody>\n<tr>\n<td>b</td>\n</tr>\n</tbody>\n</table>",
    );
    expect(html("```js\na < b\n```")).toBe("<pre><code>a &#x3C; b\n</code></pre>");
    expect(html("> ~~a~~ **b**")).toBe(
      "<blockquote>\n<p><del>a</del> <strong>b</strong></p>\n</blockquote>",
    );
    expect(html("3. a")).toBe('<ol start="3">\n<li>a</li>\n</ol>');
    expect(html("a\\\nb\n\n---")).toBe("<p>a<br>\nb</p>\n<hr>");
  });

  test("raw HTML is dropped, and the text between inline tags stays", () => {
    expect(html("a <b onclick=x>b</b> <!-- c -->\n\n<div>d</div>")).toBe("<p>a b </p>");
  });

  test("footnotes link to each other, and not to those of another document", () => {
    const markdown = "a[^n]\n\n[^n]: note";
    const page = parseHtml(html(markdown));
    const [to, back] = page.querySelectorAll("a");
    for (const link of [to, back]) {
      expect(link?.hasAttribute("target")).toBe(false);
      expect(page.getElementById(link?.getAttribute("href")?.slice(1) ?? "")).not.toBeNull();
    }
    expect(back?.getAttribute("aria-label")).toBe("Back to reference 1");

    const other = render(markdown, { ...FILE, path: "ROADMAP.md" });
    const otherIds = [...parseHtml(other.ok ? other.html : "").querySelectorAll("[id]")];
    expect(otherIds).toHaveLength(2);
    for (const { id } of otherIds) expect(page.getElementById(id)).toBeNull();
  });

  test.each([
    ["nothing", "", ""],
    ["a null byte", "a\0b&#0;c", "<p>a\ufffdb\ufffdc</p>"],
    ["a byte order mark", "\ufeff# a", "<h3>a</h3>"],
    [
      "broken UTF-8",
      Buffer.from([0x61, 0xc3, 0x28, 0xff]).toString("utf8"),
      "<p>a\ufffd(\ufffd</p>",
    ],
    ["half of a surrogate pair", "a\ud800b", "<p>a\ufffdb</p>"],
    ["a carriage return", "a&#13;b\r\nc", "<p>a\nb\nc</p>"],
  ])("%s", (_name, markdown, expected) => {
    expect(html(markdown)).toBe(expected);
    expectSafe(markdown);
  });
});

/** Repeatable: the seed is in the name of a test that fails. */
function generator(seed: number): (count: number) => number {
  let state = seed;
  return (count) => {
    state = (Math.imul(state, 1_103_515_245) + 12_345) >>> 0;
    return Math.floor((state / 2 ** 32) * count);
  };
}

describe("property: any mix of markup is safe, and a browser reads the tree that was cleaned", () => {
  const PARTS = [
    ...[
      "# ",
      "## ",
      "> ",
      "- ",
      "1. ",
      "- [x] ",
      "    ",
      "\t",
      "\n",
      "\n\n",
      "| ",
      " |",
      "\n|-|-|\n",
    ],
    ...["*", "**", "_", "~~", "`", "```", "~~~", "[", "]", "(", ")", "![", "](", "[^1]", "[^1]: "],
    ...[
      "<",
      ">",
      "&",
      '"',
      "'",
      "=",
      "\\",
      "/",
      "//",
      "<!--",
      "-->",
      "<![CDATA[",
      "]]>",
      "<?",
      "\0",
    ],
    ...[
      "<script>",
      "</script>",
      "<style>",
      "</style>",
      "<svg>",
      "<math>",
      "<table>",
      "<p>",
      "</p>",
    ],
    ...[
      "<a href=x>",
      "<img src=x onerror=y>",
      " onload=x ",
      "javascript:",
      "data:",
      "https://a.example",
    ],
    ...[
      "&#13;",
      "&#x3c;",
      "&lt;",
      "&colon;",
      "\r",
      "\u2028",
      "\u202e",
      "\ud800",
      "é",
      "word",
      " ",
      "www.a.example",
    ],
  ];

  test.each(Array.from({ length: 40 }, (_, seed) => seed + 1))("seed %i", (seed) => {
    const next = generator(seed);
    for (let document = 0; document < 25; document += 1) {
      const markdown = Array.from({ length: 1 + next(60) }, () => PARTS[next(PARTS.length)]).join(
        "",
      );
      expectSafe(markdown);
    }
  });
});

describe("limits", () => {
  /** For tests of the size. They must not depend on how fast the machine is. */
  const PATIENT = { ...LIMITS, timeMs: 60 * SECOND };

  test(
    "a document of 1 MB, the limit, is shown",
    async () => {
      const markdown = "a".repeat(MAX_SOURCE_BYTES);
      const result = await renderInThread(markdown, FILE, PATIENT);
      expect(result).toEqual({ ok: true, html: `<p>${markdown}</p>` });
    },
    2 * PATIENT.timeMs,
  );

  test("HTML that grows over its limit is refused", () => {
    const address = `https://example.com/${"a".repeat(10_000)}`;
    const markdown = `${"[a] ".repeat(MAX_HTML_BYTES / 10_000)}\n\n[a]: ${address}`;
    expect(render(markdown, FILE)).toEqual({ ok: false, code: "too_large" });
  });

  /** The limit is 5 seconds. The rest is for a busy machine, which takes longer to stop a thread. */
  const IN_TIME = 10 * SECOND;
  const near = (part: string) => part.repeat(Math.floor(MAX_SOURCE_BYTES / part.length));

  test.each([
    ["10,000 nested lists", "- ".repeat(10_000) + "a"],
    ["10,000 nested quotes", "> ".repeat(10_000) + "a"],
    ["1 MB of nested lists", near("- ")],
    ["1 MB of open brackets", near("[")],
    ["1 MB of open images", near("![")],
    ["1 MB of open links", near("[a](")],
    ["1 MB of emphasis", near("*a_ ")],
    ["1 MB of open tags", near("<a ")],
    ["1 MB of backticks", near("`a``")],
    [
      "a table that fills its empty cells",
      `${"|a".repeat(5_000)}|\n${"|-".repeat(5_000)}|\n${"|\n".repeat(100_000)}`,
    ],
    [
      "a long address that 200,000 links use",
      `${"[a] ".repeat(200_000)}\n\n[a]: https://example.com/${"a".repeat(200_000)}`,
    ],
  ])(
    "%s ends in time, with safe HTML or a code",
    async (_name, markdown) => {
      const start = performance.now();
      const result = await renderMarkdown(markdown, FILE);
      expect(performance.now() - start).toBeLessThan(IN_TIME);
      if (result.ok) expect(findings(result.html)).toEqual([]);
      else expect(result.code).toMatch(/^(too_large|too_slow|failed)$/);
    },
    2 * IN_TIME,
  );

  test(
    "a parse over 5 s ends with a code, and the document that waited for it is shown",
    async () => {
      const results = await Promise.all([
        renderMarkdown(near("> "), FILE),
        // If its time had started at the call, it would be over now.
        renderMarkdown("*hi*", FILE),
      ]);
      expect(results).toEqual([
        { ok: false, code: "too_slow" },
        { ok: true, html: "<p><em>hi</em></p>" },
      ]);
    },
    2 * IN_TIME,
  );

  test(
    "2,000 links and a table with 2,000 rows are shown",
    async () => {
      const links = "[a](b.md) ".repeat(2_000);
      const table = `| a | b |\n| - | - |\n${"| c | d |\n".repeat(2_000)}`;
      const result = await renderInThread(`${links}\n\n${table}`, FILE, PATIENT);
      const page = parseHtml(result.ok ? result.html : "");
      expect(page.querySelectorAll("a")).toHaveLength(2_000);
      expect(page.querySelectorAll("tbody tr")).toHaveLength(2_000);
    },
    2 * PATIENT.timeMs,
  );
});
