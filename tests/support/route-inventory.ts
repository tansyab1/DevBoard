import { lstatSync, readdirSync, readFileSync } from "node:fs";
import { basename, extname, join } from "node:path";
import ts from "typescript";

/*
 * The route inventory (ADR-0003, SR-3): finds every file under `app/` that answers requests, and what
 * guards it. It reads the syntax tree, so comments and texts do not count. It accepts one way of
 * writing a guarded route and reports everything else, also what it does not understand.
 */

export interface SourceFile {
  /** From the root folder, with `/`. */
  readonly path: string;
  readonly source: string;
}

type Access = "owner" | "public" | "signature";

export interface Entry {
  readonly file: string;
  readonly url: string;
  readonly kind: string;
  /** The access of each method of a route handler. Empty for a page. */
  readonly methods: Readonly<Record<string, Access>>;
}

/** The public list of ADR-0003, with the access that each address has. Everything else needs the owner. */
export const PUBLIC_ROUTES: ReadonlyMap<string, "public" | "signature"> = new Map([
  ["/sign-in", "public"],
  ["/access-denied", "public"],
  ["/auth/github/start", "public"],
  ["/auth/github/callback", "public"],
  ["/api/webhooks/github", "signature"],
  ["/api/v1/instance/deletion/{deletionId}", "public"],
  ["/healthz", "public"],
  ["/readyz", "public"],
]);
/**
 * Routes that may read their query without the check of the kit, because their contract has no 422 for a
 * wrong one. They check it themselves, so each one needs its own tests for repeated and unknown parameters.
 */
const RAW_QUERY_ROUTES: readonly string[] = ["/auth/github/callback"];
/**
 * Files around every page, also the public ones, with what each may import beside `VIEW_ONLY`. They must
 * show nothing of the owner.
 */
const PUBLIC_SHELLS: ReadonlyMap<string, readonly string[]> = new Map([
  [
    "app/layout.tsx",
    [
      "next",
      "react-dom",
      "@/i18n/intl-provider",
      "@/i18n/catalogue",
      "./fonts.css",
      "./globals.css",
    ],
  ],
]);
/** Files of metadata routes, such as an icon. They are public, so each one is listed here. */
const PUBLIC_METADATA: readonly string[] = [];
/** Files of `public/`. Next.js serves them to everybody, so each one is listed here. */
const PUBLIC_FILES: readonly string[] = [];
/** Pages that get their check later. Until then they may use nothing, so there is nothing to protect. */
const WAITING_FOR_CHECK: ReadonlyMap<string, string> = new Map([["app/(owner)/page.tsx", "T-034"]]);

const KIT = "@/app/api/_route/define-route";
const PAGE_GUARD = "@/features/auth/infrastructure/owner-page";
const PAGE_GUARD_NAME = "requireOwnerPage";

const METHODS = new Set(["GET", "HEAD", "OPTIONS", "POST", "PUT", "PATCH", "DELETE"]);
const READS = new Set(["GET", "HEAD"]);
const CODE = new Set([".ts", ".tsx", ".js", ".jsx"]);
/** Next.js makes no route of these, but other files can import them. */
const OTHER_MODULES = new Set([".mjs", ".cjs", ".mts", ".cts"]);
const STYLES = ".css";
const TEST = /\.test\.tsx?$/;
const GUARDED = new Set(["page", "layout", "template", "default"]);
/** Shown without the page and its check. */
const FALLBACKS = new Set([
  "loading",
  "error",
  "global-error",
  "not-found",
  "global-not-found",
  "forbidden",
  "unauthorized",
]);
/** What a fallback may import: nothing that reads data. */
const VIEW_ONLY =
  /^(?:react|next\/link|next-intl|lucide-react|@\/(?:components|hooks|lib)(?:\/[\w-]+(?:\.[\w-]+)*)+)$/;
/** What reaches data without an import. */
const DATA_GLOBALS = new Set(["fetch", "process", "globalThis"]);
/** `..` behind the alias leaves the folder that the path seems to name. */
const WAY_UP = /^@\/(?:.*\/)?\.\.(?:\/|$)/;
const METADATA =
  /^(?:favicon|robots|manifest|sitemap|(?:icon|apple-icon|opengraph-image|twitter-image)\d*)\.(?:alt\.)?\w+$/;
const FIXED_PAGE_EXPORTS = new Set(["metadata", "viewport", "dynamic", "runtime", "maxDuration"]);
const COMPUTED_PAGE_EXPORTS = new Set(["generateMetadata", "generateViewport"]);

/** In the root folder: other routers, what runs before every page, and what configures Next.js. */
const ROOT_ENTRY = /^(?:pages|src|(?:proxy|middleware|next\.config)\..+)$/;
/** `proxy.ts` comes with T-011. A test reads `next.config.ts`. */
const KNOWN_ROOT_ENTRIES = new Set(["proxy.ts", "next.config.ts"]);
/** Folders that tools fill. Names with a dot at the start are left out as well. */
const NOT_SOURCE = new Set([
  "node_modules",
  "coverage",
  "dist",
  "build",
  "out",
  "playwright-report",
  "test-results",
]);

/** Reads files, and all files of folders. Throws for a link, because its target could be anywhere. */
export function readFiles(root: string, names: readonly string[]): SourceFile[] {
  return names.flatMap((name) => {
    const item = lstatSync(join(root, name));
    if (item.isDirectory()) {
      return readFiles(
        root,
        readdirSync(join(root, name)).map((child) => `${name}/${child}`),
      );
    }
    if (!item.isFile()) throw new Error(`${name} is no ordinary file`);
    const isCode = CODE.has(extname(name)) || OTHER_MODULES.has(extname(name));
    return [{ path: name, source: isCode ? readFileSync(join(root, name), "utf8") : "" }];
  });
}

/** Every file of the project that can hold code. A new folder counts without being named here. */
export function readSources(root: string): SourceFile[] {
  const isSource = (name: string) => !name.startsWith(".") && !NOT_SOURCE.has(name);
  return readFiles(root, readdirSync(root).filter(isSource));
}

/** What Next.js serves or runs beside `app/`: one text for each file that nobody has listed. */
export function inspectRoot(root: string): string[] {
  const names = readdirSync(root);
  const entries = names.filter(
    (name) => ROOT_ENTRY.test(name) && !TEST.test(name) && !KNOWN_ROOT_ENTRIES.has(name),
  );
  const served = readFiles(root, names.includes("public") ? ["public"] : [])
    .map(({ path }) => path)
    .filter((path) => !PUBLIC_FILES.includes(path));
  return [
    ...entries.map((name) => `${name}: Next.js would serve it, run it or read its settings`),
    ...served.map((path) => `${path}: a public file must be listed`),
  ];
}

/** What answers requests, and one text for each problem. */
export function inspectApp(files: readonly SourceFile[]): { entries: Entry[]; problems: string[] } {
  const results = files.map(inspectFile);
  return {
    entries: results.flatMap(({ entry }) => entry ?? []),
    problems: results.flatMap(({ problems }, index) =>
      problems.map((problem) => `${files[index]?.path}: ${problem}`),
    ),
  };
}

interface Result {
  readonly entry?: Entry | undefined;
  readonly problems: readonly string[];
}

function inspectFile(file: SourceFile): Result {
  const { path } = file;
  const name = basename(path);
  const extension = extname(path);
  if (TEST.test(path)) return { problems: [] };
  if (isServerAction(file))
    return { problems: ["a server action is an entry point without a guard"] };
  const { entry, problems } = inspectKind(file, name, extension);
  const isUp = CODE.has(extension) && modulesOf(parse(file)).some((from) => WAY_UP.test(from));
  return { entry, problems: [...problems, ...(isUp ? ["an import with `..` behind `@/`"] : [])] };
}

function inspectKind(file: SourceFile, name: string, extension: string): Result {
  const { path } = file;
  // Next.js serves nothing from a folder whose name starts with an underscore.
  const isPrivate = path
    .split("/")
    .slice(0, -1)
    .some((folder) => folder.startsWith("_"));
  if (isPrivate && CODE.has(extension)) return { problems: [] };
  if (METADATA.test(name)) {
    if (PUBLIC_METADATA.includes(path)) return { problems: [] };
    return { problems: ["a metadata route is public, so it must be listed"] };
  }
  if (extension === STYLES) return { problems: [] };
  if (!CODE.has(extension)) return { problems: ["an unknown kind of file"] };

  const kind = basename(path, extension);
  const url = urlOf(path);
  if (kind === "route") return inspectRoute(file, url);
  if (GUARDED.has(kind)) {
    const entry = { file: path, url, kind, methods: {} };
    return { entry, problems: pageProblems(file, kind, url) };
  }
  return { problems: FALLBACKS.has(kind) ? viewProblems(file) : [] };
}

/** The address as the contract writes it. Next.js drops groups and slots and decodes the rest. */
function urlOf(path: string): string {
  const parts = path
    .split("/")
    .slice(1, -1)
    .filter((part) => !/^(?:\([^.)][^)]*\)|@.+)$/.test(part))
    .map((part) => decodeURIComponent(part).replace(/^\[(.+)\]$/, "{$1}"));
  return `/${parts.join("/")}`;
}

const parse = ({ path, source }: SourceFile): ts.SourceFile =>
  ts.createSourceFile(path, source, ts.ScriptTarget.Latest, true);

const isExported = (node: ts.Statement): boolean =>
  ts.canHaveModifiers(node) &&
  (ts.getModifiers(node) ?? []).some(({ kind }) => kind === ts.SyntaxKind.ExportKeyword);

/** The name that stands for `imported` of `from` in this file. */
function localNameOf(tree: ts.SourceFile, from: string, imported: string): string | undefined {
  for (const node of tree.statements) {
    if (!ts.isImportDeclaration(node) || !ts.isStringLiteral(node.moduleSpecifier)) continue;
    const clause = node.importClause;
    if (node.moduleSpecifier.text !== from || !clause || clause.phaseModifier) continue;
    if (!clause.namedBindings || !ts.isNamedImports(clause.namedBindings)) continue;
    for (const { propertyName, name, isTypeOnly } of clause.namedBindings.elements) {
      if (!isTypeOnly && (propertyName ?? name).text === imported) return name.text;
    }
  }
  return undefined;
}

/** `name(…)` with the arguments, or `undefined` for every other expression. */
const callOf = (node: ts.Expression | undefined, name: string | undefined) =>
  node &&
  ts.isCallExpression(node) &&
  ts.isIdentifier(node.expression) &&
  node.expression.text === name
    ? node.arguments
    : undefined;

function inspectRoute(file: SourceFile, url: string): Result {
  const tree = parse(file);
  const kit = localNameOf(tree, KIT, "defineRoute");
  const methods: Record<string, Access> = {};
  const problems: string[] = [];

  for (const node of tree.statements) {
    if (ts.isExportDeclaration(node) || ts.isExportAssignment(node)) {
      problems.push("only `export const GET = defineRoute({ … })` is allowed");
    }
    if (!isExported(node) || ts.isTypeAliasDeclaration(node) || ts.isInterfaceDeclaration(node)) {
      continue;
    }
    if (!ts.isVariableStatement(node) || !(node.declarationList.flags & ts.NodeFlags.Const)) {
      problems.push("a handler that is not made with defineRoute()");
      continue;
    }
    for (const { name, initializer } of node.declarationList.declarations) {
      const method = name.getText(tree);
      const definition = METHODS.has(method) ? callOf(initializer, kit)?.[0] : undefined;
      const access = definition && accessOf(definition, url);
      if (!access) problems.push(`${method} is not made with defineRoute(), or not for ${url}`);
      else if (!isAllowed(url, method, access)) {
        problems.push(`${method} has the access ${access}, which the public list does not give it`);
      } else methods[method] = access;
      if (definition && hasRawQuery(definition) && !RAW_QUERY_ROUTES.includes(url)) {
        problems.push(`${method} reads its query without a check, which only a listed route may`);
      }
    }
  }
  if (Object.keys(methods).length === 0) problems.push("no handler was found");
  return { entry: { file: file.path, url, kind: "route", methods }, problems };
}

/** Whatever its value is. `accessOf()` already refuses a definition with a name that cannot be read. */
const hasRawQuery = (definition: ts.Expression): boolean =>
  ts.isObjectLiteralExpression(definition) &&
  definition.properties.some(
    ({ name }) =>
      name && (ts.isIdentifier(name) || ts.isStringLiteral(name)) && name.text === "rawQuery",
  );

function isAllowed(url: string, method: string, access: Access): boolean {
  if (access === "owner") return true;
  return PUBLIC_ROUTES.get(url) === access && (access === "signature" || READS.has(method));
}

/** The access in a definition, if every part can be read and it is for this address. */
function accessOf(definition: ts.Expression, url: string): Access | undefined {
  if (!ts.isObjectLiteralExpression(definition)) return undefined;
  const texts = new Map<string, string>();
  for (const property of definition.properties) {
    if (!property.name || !(ts.isIdentifier(property.name) || ts.isStringLiteral(property.name))) {
      return undefined;
    }
    const name = property.name.text;
    if (name !== "access" && name !== "route") continue;
    if (!ts.isPropertyAssignment(property) || !ts.isStringLiteral(property.initializer)) {
      return undefined;
    }
    if (texts.has(name)) return undefined;
    texts.set(name, property.initializer.text);
  }
  if (texts.get("route") !== url) return undefined;
  const access = texts.get("access") ?? "owner";
  return access === "owner" || access === "public" || access === "signature" ? access : undefined;
}

function pageProblems(file: SourceFile, kind: string, url: string): string[] {
  if (kind === "page" && PUBLIC_ROUTES.get(url) === "public") return [];
  const shellImports = PUBLIC_SHELLS.get(file.path);
  if (shellImports) return viewProblems(file, shellImports);
  const tree = parse(file);
  if (WAITING_FOR_CHECK.has(file.path) && usesNothing(tree)) return [];

  const guard = localNameOf(tree, PAGE_GUARD, PAGE_GUARD_NAME);
  const problems: string[] = [];
  if (some(tree, isOtherUseOfGuard)) {
    problems.push(`${PAGE_GUARD_NAME} may only be imported under this name and called`);
  }
  let hasView = false;
  for (const node of tree.statements) {
    if (ts.isExportDeclaration(node) || ts.isExportAssignment(node)) {
      problems.push("the page must be a function in this file");
    }
    if (!isExported(node) || ts.isTypeAliasDeclaration(node) || ts.isInterfaceDeclaration(node)) {
      continue;
    }
    if (ts.isFunctionDeclaration(node)) {
      const isDefault = (ts.getCombinedModifierFlags(node) & ts.ModifierFlags.Default) !== 0;
      if (isDefault) hasView = true;
      const name = node.name?.text ?? "";
      if (!isDefault && !COMPUTED_PAGE_EXPORTS.has(name)) problems.push(`the export ${name}`);
      if (!startsWithGuard(node, guard)) {
        problems.push(`${name} does not start with \`await requireOwnerPage()\``);
      }
      continue;
    }
    if (!ts.isVariableStatement(node)) {
      problems.push("the export of an unknown kind");
      continue;
    }
    const isConst = (node.declarationList.flags & ts.NodeFlags.Const) !== 0;
    for (const { name, initializer } of node.declarationList.declarations) {
      const text = name.getText(tree);
      if (!FIXED_PAGE_EXPORTS.has(text)) problems.push(`the export ${text}`);
      // The module runs without a check, so what it computes is there for everybody.
      if (!isConst || !isLiteral(initializer) || some(tree, isOtherUseOf(name, text))) {
        problems.push(`${text} must be a constant of literal values that nothing else uses`);
      }
    }
  }
  return hasView ? problems : [...problems, "no page was found"];
}

function startsWithGuard(node: ts.FunctionDeclaration, guard: string | undefined): boolean {
  // A default value or a computed name would run before the check, however deep it stands.
  if (node.parameters.some((parameter) => some(parameter, runsCode))) return false;
  const first = node.body?.statements[0];
  if (!first || !ts.isExpressionStatement(first) || !ts.isAwaitExpression(first.expression)) {
    return false;
  }
  return callOf(first.expression.expression, guard) !== undefined;
}

const runsCode = (node: ts.Node): boolean =>
  ts.isComputedPropertyName(node) ||
  ((ts.isParameter(node) || ts.isBindingElement(node)) && node.initializer !== undefined);

/**
 * Every place with the name of the guard, except its import and a call. Anything else could give the name
 * another meaning: an inner function, a parameter, a variable or another import.
 */
function isOtherUseOfGuard(node: ts.Node): boolean {
  if (!ts.isIdentifier(node) || node.text !== PAGE_GUARD_NAME) return false;
  const { parent } = node;
  if (ts.isCallExpression(parent)) return parent.expression !== node;
  // An import of this name from elsewhere is found too, because the page then starts with no guard.
  return !ts.isImportSpecifier(parent) || parent.propertyName !== undefined;
}

/** Another place with this name that is not only the name of a property. */
const isOtherUseOf =
  (declared: ts.Node, text: string) =>
  (node: ts.Node): boolean =>
    ts.isIdentifier(node) &&
    node.text === text &&
    node !== declared &&
    !(ts.isPropertyAccessExpression(node.parent) && node.parent.name === node) &&
    !(ts.isPropertyAssignment(node.parent) && node.parent.name === node) &&
    !ts.isPropertySignature(node.parent);

/** A value that stands in the file as it is, without a name, a call or a getter. */
function isLiteral(node: ts.Expression | undefined): boolean {
  if (!node) return false;
  if (ts.isAsExpression(node) || ts.isSatisfiesExpression(node)) return isLiteral(node.expression);
  if (ts.isPrefixUnaryExpression(node)) return ts.isNumericLiteral(node.operand);
  if (ts.isArrayLiteralExpression(node)) return node.elements.every(isLiteral);
  if (ts.isObjectLiteralExpression(node)) {
    return node.properties.every(
      (property) =>
        ts.isPropertyAssignment(property) &&
        !ts.isComputedPropertyName(property.name) &&
        isLiteral(property.initializer),
    );
  }
  return (
    ts.isStringLiteralLike(node) ||
    ts.isNumericLiteral(node) ||
    [ts.SyntaxKind.TrueKeyword, ts.SyntaxKind.FalseKeyword, ts.SyntaxKind.NullKeyword].includes(
      node.kind,
    )
  );
}

function some(node: ts.Node, test: (node: ts.Node) => boolean): boolean {
  return test(node) || (ts.forEachChild(node, (child) => some(child, test) || undefined) ?? false);
}

const isDynamicImport = (node: ts.Node): boolean =>
  ts.isCallExpression(node) &&
  (node.expression.kind === ts.SyntaxKind.ImportKeyword || node.expression.getText() === "require");

/** No import, call, property or await: such a page can only show what stands in its file. */
const usesNothing = (tree: ts.SourceFile): boolean =>
  !some(
    tree,
    (node) =>
      ts.isImportDeclaration(node) ||
      ts.isExportDeclaration(node) ||
      ts.isCallExpression(node) ||
      ts.isPropertyAccessExpression(node) ||
      ts.isElementAccessExpression(node) ||
      ts.isAwaitExpression(node),
  );

/** A view that everybody can get: it may show what is the same for all, and reach no data. */
function viewProblems(file: SourceFile, furtherImports: readonly string[] = []): string[] {
  const tree = parse(file);
  const problems = modulesOf(tree)
    .filter((from) => !VIEW_ONLY.test(from) && !furtherImports.includes(from))
    .map((from) => `a view without a check may not use ${from}`);
  if (some(tree, isDynamicImport)) problems.push("a view without a check may not load modules");
  if (some(tree, namesDataGlobal)) {
    problems.push(`a view without a check may not use ${[...DATA_GLOBALS].join(", ")}`);
  }
  return problems;
}

const namesDataGlobal = (node: ts.Node): boolean =>
  (ts.isIdentifier(node) || ts.isStringLiteralLike(node)) && DATA_GLOBALS.has(node.text);

/** The modules that a file names, in every way of loading one. */
function modulesOf(tree: ts.SourceFile): string[] {
  const modules: string[] = [];
  const visit = (node: ts.Node): void => {
    const from =
      ts.isImportDeclaration(node) || ts.isExportDeclaration(node)
        ? node.moduleSpecifier
        : ts.isExternalModuleReference(node)
          ? node.expression
          : isDynamicImport(node)
            ? (node as ts.CallExpression).arguments[0]
            : undefined;
    if (from && ts.isStringLiteralLike(from)) modules.push(from.text);
    ts.forEachChild(node, visit);
  };
  visit(tree);
  return modules;
}

/** Whether `"use server"` stands at the start of the file or of a function in it. */
export function isServerAction(file: SourceFile): boolean {
  if (!file.source.includes("use server")) return false;
  return some(
    parse(file),
    (node) => (ts.isSourceFile(node) || ts.isBlock(node)) && startsWithUseServer(node.statements),
  );
}

function startsWithUseServer(statements: ts.NodeArray<ts.Statement>): boolean {
  for (const statement of statements) {
    if (!ts.isExpressionStatement(statement) || !ts.isStringLiteral(statement.expression))
      return false;
    if (statement.expression.text === "use server") return true;
  }
  return false;
}
