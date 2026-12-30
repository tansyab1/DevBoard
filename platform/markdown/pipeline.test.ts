// @vitest-environment jsdom
import { readdirSync, readFileSync } from "node:fs";
import { describe, expect, test } from "vitest";
import { findings, parseHtml, simpleDom, simpleHast } from "./dom-check";
import { MAX_SOURCE_BYTES, renderMarkdown } from "./index";
import { render, toTree } from "./pipeline";
import { LIMITS, MAX_HTML_BYTES, renderInProcess } from "./thread";

const COMMIT = "0123456789abcdef0123456789abcdef01234567";
const FILE = { owner: "octo", repo: "app", ref: COMMIT, path: "docs/roadmap.md" };
const BLOB = `https://github.com/octo/app/blob/${COMMIT}`;
const SITE = '<span class="sr-only"> (opens external site)</span>';
const GITHUB = '<span class="sr-only"> (opens GitHub)</span>';
const NEW_TAB = 'target="_blank" rel="noopener noreferrer"';
const BOX = '<div role="region" tabindex="0" aria-label="Table">';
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
    for (const host of ["github.com.evil.example", "evilgithub.com", "gist.github.com"]) {
      expect(html(`[a](https://${host}/x)`)).toContain(`>a${SITE}</a>`);
    }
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

  test("a link whose address names a user is dropped", () => {
    expect(html("[https://github.com/o/r](https://github.com@evil.example/login)")).toBe(
      "<p>https://github.com/o/r</p>",
    );
    expect(html("<https://github.com@evil.example/login>")).not.toContain("<a");
  });

  test.each([
    ["an address", "https://github.com/o/r/security"],
    ["an address in a sentence", "Sign in (at https://github.com/login) now"],
    ["an address without its scheme", "github.com/login"],
    ["a host alone", "github.com"],
    ["a host with www", "www.github.com"],
    ["an address in capitals", "HTTPS://GitHub.com/"],
    ["an address with a missing slash", "https:/github.com/login"],
    ["an address with hidden characters", "https://git\u200bhub.com/login"],
    ["an address with a hidden character in its scheme", "ht\u200btps://github.com/login"],
    ["an address with a dot at the end of its host", "github.com./login"],
    ["an address in another script", "пример.рф/login"],
    ["an address with a dot of another script", "github\u3002com/login"],
    ["an address in parts", "https://**github**.com/`login`"],
    ["an address that only starts like the real one", "https://evil.example.github.com/"],
    ["an address with a user", "https://github.com@evil.example/login"],
  ])("a text that names another host is followed by the real one: %s", (_name, text) => {
    const page = parseHtml(html(`[${text}](https://evil.example/login)`));
    expect(page.querySelector("a")?.textContent).toMatch(
      / \(evil\.example\) \(opens external site\)$/,
    );
  });

  test("the real host is shown as a browser reads it, and apart from the direction of the text", () => {
    expect(html("[\u202ehttps://github.com](https://githu\u0432.com:8080/x)")).toBe(
      `<p><a href="https://xn--githu-lwe.com:8080/x" ${NEW_TAB}>\u202ehttps://github.com <span dir="ltr">(xn--githu-lwe.com:8080)</span>${SITE}</a></p>`,
    );
    expect(html("![https://github.com/a.png](https://evil.example/a.png)")).toContain(
      'Image: https://github.com/a.png <span dir="ltr">(evil.example)</span> (opens external site)</a>',
    );
  });

  test.each([
    "[https://example.com/a](https://example.com/b)",
    "[example.com/a, and more](https://www.example.com/b)",
    "[www.example.com](https://example.com/)",
    "[https://example.com.](https://example.com/)",
    "<https://example.com/a>",
    "www.example.com",
    "[the plan (v1.2.3)](https://example.com/)",
    "[1.2.3](https://example.com/compare/1.2.2...1.2.3)",
    "[and/or, 3.14 / 4: 50%](https://example.com/)",
    "[Site:https://example.com/a](https://example.com/b)",
    "[e.g. this](https://example.com/)",
    "[README.md](README.md)",
    "[docs/setup.md](docs/setup.md)",
    "[Node.js](https://github.com/nodejs/node)",
    "[a@example.com](mailto:b@example.com)",
  ])("no host is added where the text names none, or the right one: %s", (markdown) => {
    expect(html(markdown)).toContain("<a ");
    expect(html(markdown)).not.toContain('dir="ltr"');
  });

  test("an address of another host than GitHub is shown for a link to GitHub too", () => {
    expect(html("[https://bank.example/login](https://github.com/evil/x)")).toContain(
      `<span dir="ltr">(github.com)</span>${GITHUB}</a>`,
    );
  });

  test.each([
    ["no text", ""],
    ["a zero-width space", "\u200b"],
    ["spaces of other kinds", "&nbsp;\u2003"],
    ["a filler that is a letter", "\u3164"],
    ["an empty Braille cell", "\u2800"],
    ["a control character", "\u0001"],
    ["marks of direction", "\u202e\u2069"],
  ])("a link with nothing to see is dropped: %s", (_name, text) => {
    expect(html(`a[${text}](https://evil.example/)b`)).not.toContain("<a");
  });

  test.each(["x", "\u{1f680}", "&", "[^1]"])("a link with a visible %j stays", (text) => {
    expect(html(`[${text}](https://example.com/)\n\n[^1]: note`)).toContain('<a href="https:');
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

  test("a carriage return in the text of an image is a line break, as in every other text", () => {
    expect(html("![a&#13;b](x.png)")).toContain(">Image: a\nb (");
    expectSafe("![a&#13;b&#13;&#10;c](x.png) [![a&#13;b](x.png)](y)");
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
      `${BOX}<table>\n<thead>\n<tr>\n<th>a</th>\n</tr>\n</thead>\n<tbody>\n<tr>\n<td>b</td>\n</tr>\n</tbody>\n</table></div>`,
    );
    expect(html("```js\na < b\n```")).toBe("<pre><code>a &#x3C; b\n</code></pre>");
    expect(html("> ~~a~~ **b**")).toBe(
      "<blockquote>\n<p><del>a</del> <strong>b</strong></p>\n</blockquote>",
    );
    expect(html("3. a")).toBe('<ol start="3">\n<li>a</li>\n</ol>');
    expect(html("a\\\nb\n\n---")).toBe("<p>a<br>\nb</p>\n<hr>");
  });

  test("each table is in a box that can take the focus and has a name", () => {
    const table = "| a |\n| - |\n| b |";
    const nested = [table, `- x\n\n${table.replace(/^/gm, "  ")}`, table.replace(/^/gm, "> ")];
    const page = parseHtml(html(nested.join("\n\n")));
    const boxes = [...page.querySelectorAll("table")].map(({ parentElement }) => parentElement);
    expect(boxes).toHaveLength(3);
    for (const box of boxes) {
      expect((box?.cloneNode() as Element).outerHTML).toBe(`${BOX}</div>`);
      expect(box?.childNodes).toHaveLength(1);
    }
    expect(boxes.map((box) => box?.parentElement?.localName)).toEqual([
      undefined,
      "li",
      "blockquote",
    ]);
  });

  test("a file cannot make such a box itself", () => {
    const own = '<div role="region" tabindex="0" aria-label="Sign in">';
    for (const markdown of [
      `${own}x</div>`,
      `${own}\n\nx\n\n</div>`,
      `a ${own}x</div>`,
      `[a](# "x"){role=region tabindex=0}`,
      `<table role="region" tabindex="0"><tr><td>x</td></tr></table>`,
    ]) {
      expect(html(markdown)).not.toMatch(/<(div|table)|<[^>]*(role|tabindex|aria-label)=/);
    }
    // Around a table of its own, only the box of DevBoard is left.
    const output = html(`${own}\n\n| <b role="region" tabindex="5">a</b> |\n| - |\n\n</div>`);
    expect(output.match(/<[^>]*(role|tabindex|aria-label)=[^>]*>/g)).toEqual([BOX]);
    expect(findings(output)).toEqual([]);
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

    const others = [{ owner: "other" }, { repo: "other" }, { ref: "other" }, { path: "other.md" }];
    for (const file of others) {
      const other = render(markdown, { ...FILE, ...file });
      const otherIds = [...parseHtml(other.ok ? other.html : "").querySelectorAll("[id]")];
      expect(otherIds).toHaveLength(2);
      for (const { id } of otherIds) expect(page.getElementById(id)).toBeNull();
    }
  });

  test("no two footnotes have the same id, and each way back leads to its own reference", () => {
    // By their names alone, the second reference to "x" and the first to "x-2" would be the same.
    const page = parseHtml(html("a[^x] b[^X] c[^x-2] d[^é]\n\n[^x]: 1\n[^x-2]: 2\n[^é]: 3"));
    const ids = [...page.querySelectorAll("[id]")].map(({ id }) => id);
    expect(ids).toHaveLength(7);
    expect(new Set(ids).size).toBe(7);
    const leadsTo = (link: Element) =>
      page.getElementById(link.getAttribute("href")?.slice(1) ?? "")?.textContent;
    const back = [...page.querySelectorAll("a[aria-label]")];
    expect(back.map(leadsTo)).toEqual(["1", "1", "2", "3"]);
    expect(new Set(back.map((link) => link.getAttribute("href"))).size).toBe(4);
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
      const result = await renderInProcess(markdown, FILE, PATIENT);
      expect(result).toEqual({ ok: true, html: `<p>${markdown}</p>` });
    },
    2 * PATIENT.timeMs,
  );

  test("more than 5 MB of HTML gives failed", () => {
    expect(MAX_HTML_BYTES).toBe(5 * 1_024 * 1_024);
    const address = `https://example.com/${"a".repeat(10_000)}`;
    const markdown = `${"[a] ".repeat(MAX_HTML_BYTES / 10_000)}\n\n[a]: ${address}`;
    // Not `too_large`, whose text speaks of a source over 1 MB. This one is small.
    expect(Buffer.byteLength(markdown)).toBeLessThan(MAX_SOURCE_BYTES);
    expect(render(markdown, FILE)).toEqual({ ok: false, code: "failed" });
  });

  test("the limit of the HTML counts bytes, not characters", () => {
    // Most of it is one address used often, which is quick to parse.
    const links = "[a] ".repeat(500);
    const address = `[a]: https://example.com/${"a".repeat(10_000)}`;
    const ofBytes = (bytes: number) =>
      render(`${links}\n\n${"a".repeat(bytes % 2)}${"é".repeat(bytes / 2)}\n\n${address}`, FILE);

    const least = ofBytes(2);
    const left = MAX_HTML_BYTES - Buffer.byteLength(least.ok ? least.html : "") + 2;
    expect(left).toBeGreaterThan(10_000);
    // Two bytes for each "é", so both are far from the limit in characters.
    expect(ofBytes(left)).toMatchObject({ ok: true });
    expect(ofBytes(left + 1)).toEqual({ ok: false, code: "failed" });
  });

  /** The limit is 5 seconds. The rest is for a busy machine, which takes longer to stop a process. */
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
      const result = await renderMarkdown(markdown, FILE, undefined);
      expect(performance.now() - start).toBeLessThan(IN_TIME);
      if (result?.ok) expect(findings(result.html)).toEqual([]);
      else expect(result?.code).toMatch(/^(too_large|too_slow|failed)$/);
    },
    2 * IN_TIME,
  );

  test(
    "a parse over 5 s ends with a code, and the document that waited for it is shown",
    async () => {
      const results = await Promise.all([
        renderMarkdown(near("> "), FILE, undefined),
        // If its time had started at the call, it would be over now.
        renderMarkdown("*hi*", FILE, undefined),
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
      const result = await renderInProcess(`${links}\n\n${table}`, FILE, PATIENT);
      const page = parseHtml(result.ok ? result.html : "");
      expect(page.querySelectorAll("a")).toHaveLength(2_000);
      expect(page.querySelectorAll("tbody tr")).toHaveLength(2_000);
    },
    2 * PATIENT.timeMs,
  );
});
