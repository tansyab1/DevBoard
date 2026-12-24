/*
 * `pnpm size`: the budgets of constitution §3 for every page of the last `pnpm build` (NR-003). Only the
 * build knows what a page loads, so this asks it.
 *
 * - Counted: the files that the browser loads for the first view of a page. Not counted: parts that load on
 *   demand, scripts inside the HTML, and the polyfills that only browsers without modules load.
 * - Unit: 1 kB is 1000 bytes, each file gzipped on its own at level 9. The server sends level 6, which is
 *   about 0.3 kB more for a page.
 * - A new page is measured without a change here.
 */
import { access, readFile } from "node:fs/promises";
import { join } from "node:path";
import { pathToFileURL } from "node:url";

const APP_SCREEN = { js: "300 kB", css: "50 kB" };
const BUDGETS = { "/sign-in": { js: "150 kB", css: "30 kB" } };

// size-limit starts here too, as it takes package.json from this folder.
const build = join(process.cwd(), ".next");
const readJson = async (path) => JSON.parse(await readFile(join(build, path), "utf8"));

/** The style sheets of a page. The build names them only in a script that sets a global variable. */
async function stylesOf(appPath) {
  await import(
    pathToFileURL(join(build, `server/app${appPath}_client-reference-manifest.js`)).href
  );
  const { entryCSSFiles } = globalThis.__RSC_MANIFEST[appPath];
  return Object.values(entryCSSFiles)
    .flat()
    .map(({ path }) => join(build, path));
}

/** size-limit counts a missing file as 0 bytes. */
async function present(files) {
  const unique = [...new Set(files)];
  await Promise.all(unique.map((file) => access(file)));
  return unique;
}

async function checksOf({ route, firstLoadChunkPaths }, appPaths) {
  const { js, css } = BUDGETS[route] ?? APP_SCREEN;
  const appPath = appPaths[route];
  if (appPath === undefined) throw new Error(`The build does not say where ${route} is.`);
  const scripts = firstLoadChunkPaths.map((path) => join(build, "..", path));
  const common = { gzip: true };
  return [
    { ...common, name: `${route} JS (gzip)`, path: await present(scripts), limit: js },
    {
      ...common,
      name: `${route} CSS (gzip)`,
      path: await present(await stylesOf(appPath)),
      limit: css,
    },
  ];
}

async function checksOfBuild() {
  const pages = await readJson("diagnostics/route-bundle-stats.json").catch((cause) => {
    throw new Error("There is no complete build to measure. Run `pnpm build` first.", { cause });
  });
  const routes = Object.entries(await readJson("app-path-routes-manifest.json"));
  const appPaths = Object.fromEntries(routes.map(([appPath, route]) => [route, appPath]));
  const missing = Object.keys(BUDGETS).filter(
    (route) => !pages.some((page) => page.route === route),
  );
  if (missing.length > 0) throw new Error(`The build has no page ${missing.join(", ")}.`);
  return (await Promise.all(pages.map((page) => checksOf(page, appPaths)))).flat();
}

export default await checksOfBuild();
