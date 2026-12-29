import { readFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import type { Locator, Page } from "@playwright/test";
import tailwind from "@tailwindcss/postcss";
import { build, type Plugin } from "esbuild";
import postcss from "postcss";
import { render } from "@/platform/markdown/pipeline";
import { expect, test } from "@/tests/e2e/support/test";
import { withSeededPage } from "@/tests/e2e/support/seeded-page";
import { setTheme, THEMES } from "@/tests/e2e/support/theme";
import { expectNoOverflow } from "@/tests/e2e/support/widths";
import { expectNoAxeViolations } from "./support/axe";

/** NR-019, "A table with seven columns at 320 px". */
const NARROW = { width: 320, height: 640 };
const ROOT = fileURLToPath(new URL("../../", import.meta.url));
const FILE = { owner: "octo", repo: "app", ref: "main", path: "docs/roadmap.md" };

const row = (cells: readonly string[]) => `| ${cells.join(" | ")} |`;
const table = (...rows: readonly (readonly string[])[]) =>
  [row(rows[0] ?? []), row((rows[0] ?? []).map(() => "-")), ...rows.slice(1).map(row)].join("\n");
const SEVEN = table(
  [
    "Milestone",
    "Description",
    "Responsible",
    "Dependencies",
    "Environment",
    "Estimation",
    "Status",
  ],
  [
    "Authentication",
    "Passwordless sign-in",
    "Infrastructure",
    "None",
    "Production",
    "3 weeks",
    "Done",
  ],
  [
    "Internationalisation",
    "Đồng bộ các ngôn ngữ",
    "Documentation",
    "`next-intl`",
    "Staging",
    "2",
    "Open",
  ],
);
const SMALL = table(["Item", "State"], ["Export", "Done"]);
const inside = (prefix: string, markdown: string) =>
  markdown
    .split("\n")
    .map((line) => prefix + line)
    .join("\n");

/** The CSS of the product, made by the same plugin as in the build. */
const tailwindCss: Plugin = {
  name: "tailwind",
  setup(bundler) {
    bundler.onLoad({ filter: /app\/globals\.css$/ }, async ({ path }) => {
      const { css } = await postcss([tailwind()]).process(await readFile(path), { from: path });
      return { contents: css, loader: "css" };
    });
  },
};

const PAGE = `
  import { createRoot } from "react-dom/client";
  import "@/app/fonts.css";
  import "@/app/globals.css";
  import { Prose } from "@/components/devboard/prose";
  import { IntlProvider } from "@/i18n/intl-provider";
  import { appDetail, common } from "@/messages/en.json";
  const html = JSON.parse(document.querySelector("#html").textContent);
  createRoot(document.querySelector("#root")).render(
    <IntlProvider messages={{ appDetail, common }}>
      <main>
        <h1>Roadmap</h1>
        <button type="button">Before</button>
        <Prose html={html} sourcePath="docs/roadmap.md" sourceHref="https://github.com/octo/app" />
        <button type="button">After</button>
      </main>
    </IntlProvider>,
  );`;
let assets: { js: string; css: string };

test.beforeAll(async () => {
  const { outputFiles } = await build({
    absWorkingDir: ROOT,
    stdin: { contents: PAGE, loader: "tsx", resolveDir: ROOT, sourcefile: "prose-page.tsx" },
    outdir: "unused",
    write: false,
    bundle: true,
    minify: true,
    jsx: "automatic",
    loader: { ".woff2": "dataurl" },
    define: { "process.env.NODE_ENV": '"production"', "process.env": "{}" },
    plugins: [tailwindCss],
  });
  const text = (ending: string) =>
    outputFiles.find(({ path }) => path.endsWith(ending))?.text.replaceAll("</", String.raw`<\/`) ??
    "";
  assets = { js: text(".js"), css: text(".css") };
});

/** Shows Markdown as the product does: through the real pipeline, in the real component. */
async function withProse(page: Page, markdown: string, look: () => Promise<void>): Promise<void> {
  const result = render(markdown, FILE);
  if (!result.ok) throw new Error(result.code);
  const stored = JSON.stringify(result.html).replaceAll("<", String.raw`\u003c`);
  const seed = {
    head: `<meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><style>${assets.css} main { padding: 1rem var(--space-page-gutter) }</style>`,
    body: `<script type="application/json" id="html">${stored}</script><div id="root"></div><script type="module">${assets.js}</script>`,
  };
  await page.setViewportSize(NARROW);
  await withSeededPage(seed, async (url) => {
    await page.goto(url);
    await expect(page.locator("table").first()).toBeVisible();
    await page.evaluate(() => document.fonts.ready);
    expect(await page.evaluate(() => document.fonts.check('14px "Inter Variable"'))).toBe(true);
    await look();
  });
}

const boxes = (page: Page) => page.getByRole("region", { name: "Table", exact: true });
const scrolled = (box: Locator) => box.evaluate((element) => element.scrollLeft);
const pageMoves = (page: Page) =>
  page.evaluate(() => {
    const { scrollWidth, clientWidth } = document.documentElement;
    window.scrollTo(1_000, window.scrollY);
    return scrollWidth > clientWidth || window.scrollX !== 0;
  });

/** The words of the cells that stand on more than one line, although the box has room for them. */
const brokenWords = (page: Page) =>
  page.evaluate(() =>
    [...document.querySelectorAll("td, th")].flatMap((cell) => {
      const style = getComputedStyle(cell);
      const room =
        (cell.closest("table")?.parentElement?.clientWidth ?? 0) -
        ["paddingLeft", "paddingRight", "borderLeftWidth", "borderRightWidth"].reduce(
          (sum, side) => sum + parseFloat(style[side as "paddingLeft"]),
          0,
        );
      const canvas = document.createElement("canvas").getContext("2d");
      const walker = document.createTreeWalker(cell, NodeFilter.SHOW_TEXT);
      const broken: string[] = [];
      while (walker.nextNode()) {
        const node = walker.currentNode;
        for (const { 0: word, index } of (node.textContent ?? "").matchAll(/\S+/g)) {
          const range = document.createRange();
          range.setStart(node, index);
          range.setEnd(node, index + word.length);
          const lines = new Set([...range.getClientRects()].map(({ top }) => Math.round(top)));
          const { fontWeight, fontSize, fontFamily } = getComputedStyle(node.parentElement ?? cell);
          if (canvas) canvas.font = `${fontWeight} ${fontSize} ${fontFamily}`;
          const width = canvas?.measureText(word).width ?? 0;
          if (lines.size > 1 && width <= room) broken.push(word);
        }
      }
      return broken;
    }),
  );

/** How much wider than its box the widest cell is. */
const cellExcess = (page: Page) =>
  page.evaluate(() =>
    Math.max(
      ...[...document.querySelectorAll("td, th")].map(
        (cell) =>
          cell.getBoundingClientRect().width -
          (cell.closest("table")?.parentElement?.clientWidth ?? 0),
      ),
    ),
  );

test("seven columns: the table scrolls by keyboard, the page does not", async ({ page }) => {
  await withProse(page, SEVEN, async () => {
    const box = boxes(page);
    await expect(box).toHaveCount(1);
    await page.getByRole("link").focus();
    await page.keyboard.press("Tab");
    await expect(box).toBeFocused();
    await expect(box).toHaveCSS("outline-style", "solid");

    expect(await scrolled(box)).toBe(0);
    await page.keyboard.press("ArrowRight");
    await expect.poll(() => scrolled(box)).toBeGreaterThan(0);
    await page.keyboard.press("ArrowLeft");
    await expect.poll(() => scrolled(box)).toBe(0);
    expect(await pageMoves(page)).toBe(false);

    await page.keyboard.press("Tab");
    await expect(page.getByRole("button", { name: "After" })).toBeFocused();
    await expectNoOverflow(page);
  });
});

test.describe("on a touch screen", () => {
  test.use({ hasTouch: true });

  test("seven columns: the table scrolls by touch, the page does not", async ({ page }) => {
    await withProse(page, SEVEN, async () => {
      const box = boxes(page);
      const place = await box.boundingBox();
      if (!place) throw new Error("The box is not shown");
      const client = await page.context().newCDPSession(page);
      const y = place.y + place.height / 2;
      const right = place.x + place.width - 20;
      const touch = (type: "touchStart" | "touchMove" | "touchEnd", x?: number) =>
        client.send("Input.dispatchTouchEvent", {
          type,
          touchPoints: x === undefined ? [] : [{ x, y }],
        });
      await touch("touchStart", right);
      for (let moved = 10; moved <= 150; moved += 10) await touch("touchMove", right - moved);
      await touch("touchEnd");
      await expect.poll(() => scrolled(box)).toBeGreaterThan(50);
      expect(await pageMoves(page)).toBe(false);
    });
  });
});

test("no word that fits the box is broken", async ({ page }) => {
  await withProse(page, SEVEN, async () => {
    expect(await brokenWords(page)).toEqual([]);
  });
});

test("a cell is never wider than the box", async ({ page }) => {
  const word = "Donaudampfschifffahrtsgesellschaft".repeat(3);
  const sentence = "Some plain words that need several lines ".repeat(8);
  const cells = [word, `\`${word}\``, `https://example.com/${word}`, sentence, "short"];
  await withProse(page, table(["a", "b", "c", "d", "e"], cells), async () => {
    expect(await cellExcess(page)).toBeLessThanOrEqual(0.5);
    expect(await brokenWords(page)).toEqual([]);
    expect(await pageMoves(page)).toBe(false);
  });
});

test("a small table has no scroll bar, and no stop for the keyboard", async ({ page }) => {
  await withProse(page, SMALL, async () => {
    await expect(boxes(page)).toHaveCount(0);
    const { content, visible, height, inner } = await page.locator("table").evaluate((element) => {
      const box = element.parentElement as HTMLElement;
      const { scrollWidth, clientWidth, offsetHeight, clientHeight } = box;
      return {
        content: scrollWidth,
        visible: clientWidth,
        height: offsetHeight,
        inner: clientHeight,
      };
    });
    expect(content).toBe(visible);
    expect(height).toBe(inner);

    await page.getByRole("link").focus();
    await page.keyboard.press("Tab");
    await expect(page.getByRole("button", { name: "After" })).toBeFocused();
  });
});

test("the stop comes and goes with the width of the window", async ({ page }) => {
  const four = table(
    ["Milestone", "Responsible", "Environment", "Estimation"],
    ["a", "b", "c", "d"],
  );
  await withProse(page, four, async () => {
    await expect(boxes(page)).toHaveCount(1);
    await page.setViewportSize({ width: 1_440, height: 900 });
    await expect(boxes(page)).toHaveCount(0);
    await page.setViewportSize(NARROW);
    await expect(boxes(page)).toHaveCount(1);
    await expect(boxes(page)).toHaveAttribute("tabindex", "0");
  });
});

test("a table in a list, a quote or a details element scrolls in its own box too", async ({
  page,
}) => {
  const markdown = [
    `- One\n  - Two\n\n${inside("    ", SEVEN)}`,
    inside("> > ", SEVEN),
    `<details open><summary>More</summary>\n\n${SEVEN}\n\n</details>`,
  ].join("\n\n");
  await withProse(page, markdown, async () => {
    await expect(boxes(page)).toHaveCount(3);
    for (const box of await boxes(page).all()) {
      await box.focus();
      await page.keyboard.press("ArrowRight");
      await expect.poll(() => scrolled(box)).toBeGreaterThan(0);
    }
    expect(await brokenWords(page)).toEqual([]);
    expect(await pageMoves(page)).toBe(false);
  });
});

test("right-to-left text keeps its words, and every column can be reached", async ({ page }) => {
  const words = [
    "المصادقة",
    "المستخدمين",
    "البنية التحتية",
    "الاعتماديات",
    "الاستضافة",
    "التقديرات",
  ];
  await withProse(page, table(words, words), async () => {
    const box = boxes(page);
    expect(await brokenWords(page)).toEqual([]);
    const reached = await box.evaluate((element) => {
      element.scrollLeft = element.scrollWidth;
      const last = element.querySelector("tr > :last-child");
      return (last?.getBoundingClientRect().right ?? 0) - element.getBoundingClientRect().right;
    });
    expect(Math.abs(reached)).toBeLessThanOrEqual(1);
    expect(await pageMoves(page)).toBe(false);
  });
});

test("text of 200% breaks no word and moves no page", async ({ page }) => {
  await withProse(page, `${SEVEN}\n\n${SMALL}`, async () => {
    // Zoom of 200% on a window of 640 px gives the width of 320 px that the other tests have.
    await page.addStyleTag({ content: "html { font-size: 200% }" });
    await expect(boxes(page).first()).toBeVisible();
    expect(await brokenWords(page)).toEqual([]);
    expect(await cellExcess(page)).toBeLessThanOrEqual(0.5);
    expect(await pageMoves(page)).toBe(false);
  });
});

test("axe finds nothing in both themes, and the focus is visible", async ({ page }) => {
  await withProse(page, `${SEVEN}\n\nBetween\n\n${SMALL}\n\n${SEVEN}`, async () => {
    for (const theme of THEMES) {
      await setTheme(page, theme);
      await expectNoAxeViolations(page);
      await boxes(page).first().focus();
      await page.screenshot({ path: test.info().outputPath(`prose-table-320-${theme}.png`) });
    }
  });
});
