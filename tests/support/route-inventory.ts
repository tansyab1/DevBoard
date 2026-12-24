import { readdirSync, readFileSync } from "node:fs";
import { basename, extname, join, relative } from "node:path";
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
/** Files around every page, also the public ones. They must show nothing of the owner. */
const PUBLIC_SHELLS = ["app/layout.tsx"];
/** Files of metadata routes, such as an icon. They are public, so each one is listed here. */
const PUBLIC_METADATA: readonly string[] = [];
/** Pages that get their check later. Until then they may use nothing, so there is nothing to protect. */
const WAITING_FOR_CHECK: ReadonlyMap<string, string> = new Map([["app/(owner)/page.tsx", "T-034"]]);

const KIT = "@/app/api/_route/define-route";
const PAGE_GUARD = "@/features/auth/infrastructure/owner-page";

const METHODS = new Set(["GET", "HEAD", "OPTIONS", "POST", "PUT", "PATCH", "DELETE"]);
const READS = new Set(["GET", "HEAD"]);
const CODE = new Set([".ts", ".tsx", ".js", ".jsx"]);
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
const VIEW_ONLY = /^(?:react|next\/link|next-intl|lucide-react|@\/(?:components|hooks|lib)\/.+)$/;
const METADATA =
  /^(?:favicon|robots|manifest|sitemap|(?:icon|apple-icon|opengraph-image|twitter-image)\d*)\.(?:alt\.)?\w+$/;
const FIXED_PAGE_EXPORTS = new Set(["metadata", "viewport", "dynamic", "runtime", "maxDuration"]);
const COMPUTED_PAGE_EXPORTS = new Set(["generateMetadata", "generateViewport"]);

/** Reads the files of these folders. Throws for a link, because its target could be anywhere. */
export function readFiles(root: string, folders: readonly string[]): SourceFile[] {
  return folders.flatMap((folder) =>
    readdirSync(join(root, folder), { recursive: true, withFileTypes: true }).flatMap((item) => {
      const path = relative(root, join(item.parentPath, item.name)).replaceAll("\\", "/");
      if (item.isDirectory()) return [];
      if (!item.isFile()) throw new Error(`${path} is no ordinary file`);
      const isCode = CODE.has(extname(path));
      return [{ path, source: isCode ? readFileSync(join(root, path), "utf8") : "" }];
    }),
  );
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
  readonly entry?: Entry;
  readonly problems: readonly string[];
}

function inspectFile(file: SourceFile): Result {
  const { path } = file;
  const name = basename(path);
  const extension = extname(path);
  if (TEST.test(path)) return { problems: [] };
  if (isServerAction(file))
    return { problems: ["a server action is an entry point without a guard"] };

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
  return { problems: FALLBACKS.has(kind) ? fallbackProblems(file) : [] };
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
    }
  }
  if (Object.keys(methods).length === 0) problems.push("no handler was found");
  return { entry: { file: file.path, url, kind: "route", methods }, problems };
}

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
  const isPublic =
    kind === "page" ? PUBLIC_ROUTES.get(url) === "public" : PUBLIC_SHELLS.includes(file.path);
  if (isPublic) return [];
  const tree = parse(file);
  if (WAITING_FOR_CHECK.has(file.path) && usesNothing(tree)) return [];

  const guard = localNameOf(tree, PAGE_GUARD, "requireOwnerPage");
  const problems: string[] = [];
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
    const names = ts.isVariableStatement(node)
      ? node.declarationList.declarations.map(({ name }) => name.getText(tree))
      : ["of an unknown kind"];
    for (const name of names) {
      if (!FIXED_PAGE_EXPORTS.has(name)) problems.push(`the export ${name}`);
    }
  }
  return hasView ? problems : [...problems, "no page was found"];
}

function startsWithGuard(node: ts.FunctionDeclaration, guard: string | undefined): boolean {
  // A default value would run before the check.
  if (node.parameters.some(({ initializer }) => initializer)) return false;
  const first = node.body?.statements[0];
  if (!first || !ts.isExpressionStatement(first) || !ts.isAwaitExpression(first.expression)) {
    return false;
  }
  return callOf(first.expression.expression, guard) !== undefined;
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

function fallbackProblems(file: SourceFile): string[] {
  const tree = parse(file);
  if (some(tree, isDynamicImport)) return ["a view without a check may not load other modules"];
  return tree.statements.flatMap((node) => {
    if (!ts.isImportDeclaration(node) && !ts.isExportDeclaration(node)) return [];
    const from = node.moduleSpecifier;
    if (!from || (ts.isStringLiteral(from) && VIEW_ONLY.test(from.text))) return [];
    return [`a view without a check may not use ${from.getText(tree)}`];
  });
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
