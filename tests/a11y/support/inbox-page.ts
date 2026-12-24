import { readFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import tailwind from "@tailwindcss/postcss";
import { build, type Plugin } from "esbuild";
import { imageConfigDefault } from "next/dist/shared/lib/image-config.js";
import postcss from "postcss";
import type { Seed } from "@/tests/e2e/support/seeded-page";

const ROOT = fileURLToPath(new URL("../../../", import.meta.url));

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

/** `next/image` is CommonJS. esbuild follows Node.js and gives its exports as the default, Next.js does not. */
const nextImage: Plugin = {
  name: "next-image",
  setup(bundler) {
    bundler.onResolve({ filter: /^next\/image$/ }, ({ kind, path }) =>
      kind === "import-statement" ? { path, namespace: "default-export" } : undefined,
    );
    bundler.onLoad({ filter: /.*/, namespace: "default-export" }, ({ path }) => ({
      contents: `export default require("${path}").default`,
      resolveDir: ROOT,
    }));
  },
};

/**
 * The room that S4 gives the list at each width (ux-spec.md S0 and S4): the navigation, the gutter, and 9 of
 * 12 columns from 1024 px. The bars and the scroll padding are those of accessibility.md §2. The real page
 * is built by T-095.
 */
const FRAME = `
  html { scroll-padding: calc(var(--shell-top-bar-height) + 0.5rem) 0 calc(var(--shell-tab-bar-height) + 0.5rem) }
  header, nav { background: var(--background); border: solid var(--border); border-width: 0 0 1px }
  header { position: sticky; top: 0; z-index: 1; height: var(--shell-top-bar-height) }
  nav { position: fixed; z-index: 1; inset: auto 0 0; height: var(--shell-tab-bar-height); border-width: 1px 0 0 }
  main { padding: 1rem var(--space-page-gutter) calc(var(--shell-tab-bar-height) + 0.5rem) }
  h1 { margin-bottom: 1rem }
  ul { display: flex; flex-direction: column; gap: 0.75rem }
  @media (min-width: 768px) {
    html { scroll-padding-bottom: 0.5rem }
    nav { inset: 0 auto 0 0; width: var(--shell-rail-width); height: auto; border-width: 0 1px 0 0 }
    header, main { margin-left: var(--shell-rail-width) }
    main { padding-bottom: 0.5rem }
    ul { gap: 0 }
  }
  @media (min-width: 1024px) {
    nav { width: var(--shell-sidebar-width) }
    header, main { margin-left: var(--shell-sidebar-width) }
    ul { width: calc((100% - 1.5rem) * 0.75) }
  }
`;

/** A page with the built inbox items, for `withSeededPage`: `#standard`, `#states` or `#loading`. */
export async function buildInboxPage(): Promise<Seed> {
  const { outputFiles } = await build({
    absWorkingDir: ROOT,
    entryPoints: ["tests/a11y/support/inbox-page.client.tsx"],
    outdir: "unused",
    write: false,
    bundle: true,
    minify: true,
    jsx: "automatic",
    loader: { ".woff2": "dataurl" },
    define: {
      "process.env.NODE_ENV": '"production"',
      "process.env.__NEXT_IMAGE_OPTS": JSON.stringify(imageConfigDefault),
      "process.env": "{}",
    },
    plugins: [tailwindCss, nextImage],
  });
  const text = (ending: string) =>
    outputFiles.find(({ path }) => path.endsWith(ending))?.text.replaceAll("</", String.raw`<\/`) ??
    "";
  return {
    head: `<meta name="viewport" content="width=device-width, initial-scale=1"><style>${text(".css")}${FRAME}</style>`,
    body: `<nav></nav><header></header><div id="root"></div><script type="module">${text(".js")}</script>`,
  };
}
