import { globSync, readFileSync } from "node:fs";
import { join, relative } from "node:path";
import ts from "typescript";
import { beforeAll, describe, expect, test } from "vitest";

/*
 * Finds every place that can write to a table without the lock of platform/db/instance-lock.ts (ADR-0007).
 * It asks the TypeScript compiler, not a text search, what a name refers to and whether a transaction has
 * the type `LockedTransaction`. SQL text that it cannot read counts as a write.
 *
 * It cannot find: a write inside a function or trigger of the database that a plain SELECT calls by a name
 * without a schema; a program that is started and connects by itself; a locked transaction that is kept and
 * used after its end; a database that arrives as `any` under another method name; the wrong lock mode of
 * plan.md §4.2; and a wrong order of locks. The race test that §4.2 asks of each writer covers the rest.
 */

const ROOT = join(import.meta.dirname, "../..");
const LOCK_MODULE = "platform/db/instance-lock.ts";
const SOURCES = [
  "{app,components,db,features,hooks,i18n,lib,ops,platform,scripts,worker}/**/*.{ts,tsx,mts,mjs,js}",
  "tools/github-app/**/*.{ts,mjs}",
  "*.{ts,mjs}",
];
const NO_SOURCE = /\.test\.tsx?$|\.d\.ts$|(^|\/)node_modules\//;

interface Finding {
  readonly file: string;
  readonly line: number;
  /** `insert`, `update`, `delete`, or what else was found. */
  readonly kind: string;
  /** The name of the table in platform/db/schema/, if the code names one directly. */
  readonly table?: string | undefined;
  readonly hasWhere?: boolean;
}

/** The paragraph "No lock is needed for" of plan.md §4.2, one entry for each kind of write in it. */
const EXCEPTIONS: readonly {
  readonly plan: string;
  readonly allows: (finding: Finding) => boolean;
  /** The most findings in one file. Without it there is no limit. */
  readonly atMost?: number;
}[] = [
  {
    plan: "one statement that changes or deletes the row of one session",
    // Without a condition it is "Sign out everywhere", which needs the lock.
    allows: ({ table, kind, hasWhere }) =>
      table === "sessions" && ["update", "delete"].includes(kind) && hasWhere === true,
  },
  {
    plan: "the clean-up of `github_users`",
    allows: ({ table, kind, hasWhere }) =>
      table === "githubUsers" && kind === "delete" && hasWhere === true,
  },
  {
    plan: "migrations, which run before the app starts",
    allows: ({ file }) => ["platform/db/migrator.ts", "db/migrate.ts"].includes(file),
  },
  {
    plan: "pg-boss changing the state of its own job rows",
    // The one statement that hands pg-boss its SQL. A job of ours that is queued there is still found.
    allows: ({ file, kind }) =>
      file === "platform/jobs/boss-database.ts" && kind === "SQL that cannot be read",
    atMost: 1,
  },
];

/** Who may call the two functions that skip the check, with the task that plan.md §4.2 names. */
const UNCHECKED: Readonly<Record<string, readonly string[]>> = {
  signInWithLock: ["features/auth/application/sign-in.ts"],
  deleteWithLock: [
    "features/auth/application/sign-out-everywhere.ts",
    "features/settings/application/delete-all.ts",
  ],
};

const DRIZZLE_WRITES = new Set(["insert", "update", "delete", "refreshMaterializedView"]);
/** Methods that take SQL text: `execute` of Drizzle, `query` of pg, `executeSql` of the database of pg-boss. */
const TAKES_SQL = new Set(["execute", "query", "executeSql"]);
/** pg-boss methods that add job rows. A change of the state of its own rows needs no lock. */
const ADDS_JOBS = /^(send\w*|insert|publish)$/;

/** Types of Drizzle that hold SQL text, so that a value of one is read and not trusted. */
const SQL_TYPES = new Set(["SQL", "SQLWrapper", "Aliased", "Param", "Placeholder"]);

const WRITE_WORDS =
  /\b(insert|update|delete|merge|copy|truncate|create|alter|drop|call|do|into|grant|revoke|setval|nextval|refresh|import|execute|prepare)\b/i;
const READS = /^\s*(select|with|values|table|show|explain)\b/i;
const FUNCTION_WITH_SCHEMA = /\b(?!pg_catalog\b)\w+"?\s*\.\s*"?\w+"?\s*\(/;

/** Whether the text only reads. Values and comments do not count, nor does a row lock. */
function onlyReads(text: string): boolean {
  const code = text
    .replaceAll(/--.*$/gm, " ")
    .replaceAll(/\/\*[\s\S]*?\*\//g, " ")
    .replaceAll(/'(?:[^']|'')*'/g, "''")
    .replaceAll(/\bfor\s+(no\s+key\s+)?update\b/gi, " ");
  return READS.test(code) && !WRITE_WORDS.test(code) && !FUNCTION_WITH_SCHEMA.test(code);
}

function unwrap(node: ts.Expression): ts.Expression {
  if (
    ts.isParenthesizedExpression(node) ||
    ts.isAsExpression(node) ||
    ts.isNonNullExpression(node) ||
    ts.isSatisfiesExpression(node) ||
    ts.isAwaitExpression(node)
  ) {
    return unwrap(node.expression);
  }
  return node;
}

class Inventory {
  private readonly checker: ts.TypeChecker;

  constructor(private readonly program: ts.Program) {
    this.checker = program.getTypeChecker();
  }

  findingsIn(file: string): Finding[] {
    const source = this.program.getSourceFile(join(ROOT, file));
    if (!source) throw new Error(`${file} is not part of the program.`);
    const findings: Finding[] = [];
    const visit = (node: ts.Node): void => {
      const found = this.check(node);
      if (found) {
        const line = source.getLineAndCharacterOfPosition(node.getStart(source)).line + 1;
        findings.push({ file, line, ...found });
      }
      ts.forEachChild(node, visit);
    };
    visit(source);
    return findings;
  }

  private check(node: ts.Node): Omit<Finding, "file" | "line"> | undefined {
    if (ts.isAsExpression(node) || ts.isTypeAssertionExpression(node)) return this.checkCast(node);
    if (ts.isIdentifier(node)) return this.checkUnchecked(node);
    if (ts.isPropertyAccessExpression(node)) {
      return this.checkMember(node, node.expression, node.name.text);
    }
    if (ts.isElementAccessExpression(node)) {
      const name = this.textOf(node.argumentExpression);
      if (name !== undefined) return this.checkMember(node, node.expression, name);
      return this.isDatabase(node.expression) ? { kind: "a computed method" } : undefined;
    }
    if (ts.isBindingElement(node) && ts.isObjectBindingPattern(node.parent)) {
      const name = node.propertyName ?? node.name;
      if (!ts.isIdentifier(name) && !ts.isStringLiteral(name)) return undefined;
      const from = this.checker.getTypeAtLocation(node.parent);
      const kind = this.writeKind(from, name.text);
      return kind && !this.isLocked(from) ? { kind } : undefined;
    }
    return undefined;
  }

  /** A cast to the locked type, or away from the types of a database, hides a write. */
  private checkCast(node: ts.AsExpression | ts.TypeAssertion) {
    const target = this.checker.getTypeAtLocation(node.type);
    if (this.isLocked(target)) return { kind: "a cast to LockedTransaction" };
    const hides = (target.flags & (ts.TypeFlags.Any | ts.TypeFlags.Unknown)) !== 0;
    return hides && this.isDatabase(node.expression) ? { kind: "a cast of a database" } : undefined;
  }

  private checkUnchecked(node: ts.Identifier) {
    const symbol = this.resolve(this.checker.getSymbolAtLocation(node));
    if (!symbol || !Object.hasOwn(UNCHECKED, symbol.name)) return undefined;
    if (!this.declaredIn(symbol, /platform\/db\/instance-lock\.ts$/)) return undefined;
    const file = relative(ROOT, node.getSourceFile().fileName);
    return UNCHECKED[symbol.name]?.includes(file) ? undefined : { kind: symbol.name };
  }

  private checkMember(node: ts.Expression, receiver: ts.Expression, name: string) {
    const type = this.checker.getTypeAtLocation(receiver);
    const kind = this.writeKind(type, name);
    if (!kind || this.comesFromLocked(receiver)) return undefined;
    const call = node.parent;
    const isCall = ts.isCallExpression(call) && call.expression === node;
    if (kind === "a job" && this.isInsideLockedFunction(node)) return undefined;
    if (kind === "SQL") {
      const text = isCall && call.arguments[0] ? this.sqlOf(call.arguments[0]) : undefined;
      if (text !== undefined && onlyReads(text)) return undefined;
      return { kind: text === undefined ? "SQL that cannot be read" : "SQL" };
    }
    const table = isCall && call.arguments[0] ? this.tableOf(call.arguments[0]) : undefined;
    return { kind, table, hasWhere: isCall && this.chainHas(call, "where") };
  }

  /** What the method of this type writes, by where the method is declared, not by its name alone. */
  private writeKind(type: ts.Type, name: string): string | undefined {
    if (type.flags & ts.TypeFlags.Any) {
      const isKnown = TAKES_SQL.has(name) || name === "insert";
      return isKnown ? "a method of an untyped value" : undefined;
    }
    const symbol = this.checker.getPropertyOfType(this.checker.getApparentType(type), name);
    if (!symbol) return undefined;
    if (this.declaredIn(symbol, /\/drizzle-orm\/(pg-core|node-postgres)\//)) {
      if (DRIZZLE_WRITES.has(name)) return name;
      return TAKES_SQL.has(name) && this.isDatabaseType(type) ? "SQL" : undefined;
    }
    if (this.declaredIn(symbol, /\/(@types\/pg|@types\/pg-pool|pg)\//)) {
      return TAKES_SQL.has(name) ? "SQL" : undefined;
    }
    if (!this.declaredIn(symbol, /\/pg-boss\//)) return undefined;
    if (TAKES_SQL.has(name)) return "SQL";
    return ADDS_JOBS.test(name) ? "a job" : undefined;
  }

  private declaredIn(symbol: ts.Symbol, path: RegExp): boolean {
    return (symbol.declarations ?? []).some((item) => path.test(item.getSourceFile().fileName));
  }

  /** `query` of a Drizzle database holds the relational reads, so only `execute` takes SQL there. */
  private isDatabaseType(type: ts.Type): boolean {
    const names = ["insert", "update", "delete", "execute"];
    return names.some((name) => {
      const symbol = this.checker.getPropertyOfType(type, name);
      return symbol !== undefined && this.declaredIn(symbol, /\/drizzle-orm\/|\/@types\/pg\//);
    });
  }

  private isDatabase(node: ts.Expression): boolean {
    const type = this.checker.getTypeAtLocation(node);
    const query = this.checker.getPropertyOfType(type, "query");
    return (
      this.isDatabaseType(type) ||
      (query !== undefined && this.declaredIn(query, /\/@types\/pg(-pool)?\//))
    );
  }

  private isLocked(type: ts.Type): boolean {
    return type
      .getProperties()
      .some(({ escapedName }) => String(escapedName).startsWith("__@instanceLock"));
  }

  /** Also for `transaction.with(part).insert(…)`, whose type does not say where it comes from. */
  private comesFromLocked(node: ts.Expression): boolean {
    const inner = unwrap(node);
    if (this.isLocked(this.checker.getTypeAtLocation(inner))) return true;
    if (ts.isCallExpression(inner) || ts.isPropertyAccessExpression(inner)) {
      return this.comesFromLocked(inner.expression);
    }
    return false;
  }

  /** pg-boss gets the transaction as an option of its own type, so the function around it counts. */
  private isInsideLockedFunction(node: ts.Node): boolean {
    const around = ts.findAncestor(node, ts.isFunctionLike);
    if (!around) return false;
    const isHere = around.parameters.some((parameter) =>
      this.isLocked(this.checker.getTypeAtLocation(parameter)),
    );
    return isHere || this.isInsideLockedFunction(around.parent);
  }

  private resolve(symbol: ts.Symbol | undefined): ts.Symbol | undefined {
    if (!symbol) return undefined;
    return symbol.flags & ts.SymbolFlags.Alias ? this.checker.getAliasedSymbol(symbol) : symbol;
  }

  private tableOf(node: ts.Expression): string | undefined {
    const symbol = this.resolve(this.checker.getSymbolAtLocation(node));
    return symbol && this.declaredIn(symbol, /\/platform\/db\/schema\//) ? symbol.name : undefined;
  }

  private chainHas(node: ts.Node, name: string): boolean {
    const { parent } = node;
    if (!ts.isPropertyAccessExpression(parent) || parent.expression !== node) return false;
    if (parent.name.text === name) return true;
    return ts.isCallExpression(parent.parent) && this.chainHas(parent.parent, name);
  }

  private initializerOf(node: ts.Expression): ts.Expression | undefined {
    if (!ts.isIdentifier(node)) return undefined;
    const declaration = this.resolve(this.checker.getSymbolAtLocation(node))?.valueDeclaration;
    if (!declaration || !ts.isVariableDeclaration(declaration)) return undefined;
    const isConst = (declaration.parent.flags & ts.NodeFlags.Const) !== 0;
    return isConst ? declaration.initializer : undefined;
  }

  /** The text of a constant string. */
  private textOf(given: ts.Expression): string | undefined {
    const node = unwrap(given);
    if (ts.isStringLiteralLike(node)) return node.text;
    const initializer = this.initializerOf(node);
    return initializer && this.textOf(initializer);
  }

  /** The SQL text of `sql\`…\``, a constant or `{ text: … }`. `undefined` if any part is not known. */
  private sqlOf(given: ts.Expression): string | undefined {
    const node = unwrap(given);
    const text = this.textOf(node);
    if (text !== undefined) return text;
    if (ts.isTaggedTemplateExpression(node)) return this.templateOf(node.template);
    if (ts.isObjectLiteralExpression(node)) {
      const property = node.properties.find((item) => item.name?.getText() === "text");
      const isPlain = property && ts.isPropertyAssignment(property);
      return isPlain ? this.sqlOf(property.initializer) : undefined;
    }
    const initializer = this.initializerOf(node);
    return initializer && this.sqlOf(initializer);
  }

  private templateOf(template: ts.TemplateLiteral): string | undefined {
    if (ts.isNoSubstitutionTemplateLiteral(template)) return template.text;
    let text = template.head.text;
    for (const { expression, literal } of template.templateSpans) {
      const part = this.isValue(expression) ? " $1 " : this.sqlOf(expression);
      if (part === undefined) return undefined;
      text += part + literal.text;
    }
    return text;
  }

  /** A table, a column or a value. Drizzle never puts these into the text as SQL. */
  private isValue(node: ts.Expression): boolean {
    const type = this.checker.getTypeAtLocation(node);
    if (type.flags & (ts.TypeFlags.Any | ts.TypeFlags.Unknown)) return false;
    const parts = type.isUnion() ? type.types : [type];
    return parts.every((part) => !SQL_TYPES.has(part.symbol?.name));
  }
}

const compilerOptions = (): ts.CompilerOptions => {
  const path = join(ROOT, "tsconfig.json");
  const { config } = ts.readConfigFile(path, (file) => ts.sys.readFile(file)) as { config: object };
  const { options } = ts.parseJsonConfigFileContent({ ...config, files: [] }, ts.sys, ROOT);
  return { ...options, incremental: false, noUnusedLocals: false };
};

/** The findings of one file that no exception covers. */
const notAllowed = (findings: readonly Finding[]) =>
  findings.filter((finding, index) => {
    const exception = EXCEPTIONS.find(({ allows }) => allows(finding));
    if (!exception) return true;
    const before = findings.slice(0, index).filter((earlier) => exception.allows(earlier));
    return before.length >= (exception.atMost ?? Infinity);
  });
const describeFinding = ({ file, line, kind, table }: Finding) =>
  `${file}:${line} ${kind}${table ? ` ${table}` : ""}`;

const HEAD = `
import { sql, eq } from "drizzle-orm";
import { Client, Pool } from "pg";
import type { PgBoss } from "pg-boss";
import { getWebDatabase, type Database } from "@/platform/db";
import * as lock from "@/platform/db/instance-lock";
import type { LockedTransaction } from "@/platform/db/instance-lock";
import * as schema from "@/platform/db/schema";
import { JOBS, type Jobs } from "@/platform/jobs";
import { bossDatabase } from "@/platform/jobs/boss-database";
import type { Logger } from "@/platform/logging";
import { apps, sessions } from "@/platform/db/schema";
declare const db: Database; declare const pool: Pool; declare const client: Client;
declare const log: Logger; declare const boss: PgBoss; declare const jobs: Jobs; declare const locked: LockedTransaction; declare const text: string;
const row = {} as typeof workerRow; declare const workerRow: typeof schema.workerState.$inferInsert;
`;

/** Writes without the lock. A search for `.insert(` or for `INSERT INTO` misses most of them. */
const MISSED_BY_A_SEARCH = {
  "a plain insert": `await db.insert(apps).values([]);`,
  "an upsert": `db.insert(schema.workerState).values(row).onConflictDoUpdate({ target: schema.workerState.onlyRow, set: row });`,
  "a line break and a comment before the method": `await db /* the pool */\n  .insert\n  (apps).values([]);`,
  "a method taken out of the database": `const { insert: put } = db; void put;`,
  "a bound method": `const put = db.insert.bind(db); void put;`,
  "a method in brackets": `await db["insert"](apps).values([]);`,
  "a method in brackets with a constant": `const how = "delete"; await db[how](apps);`,
  "a computed method": `const how = text as "update" | "delete"; void db[how];`,
  "another name for the database": `const reader = getWebDatabase(); await reader.update(apps).set({ stars: 1 });`,
  "a narrowed type": `const add = (to: Pick<Database, "insert">) => to.insert(apps).values([]); void add;`,
  "a transaction without the lock": `await db.transaction(async (tx) => { await tx.delete(apps); });`,
  "the pool beside a locked transaction": `await lock.writeWithLock(db, { lock: "key share", generation: 1 }, async () => { await db.delete(apps); });`,
  "a CTE of Drizzle": `const gone = db.$with("gone").as(db.delete(apps).returning()); await db.with(gone).select().from(gone);`,
  "an insert after a CTE of Drizzle": `const all = db.$with("all").as(db.select().from(apps)); await db.with(all).insert(apps).values([]);`,
  "SQL with a CTE": `await db.execute(sql\`with gone as (delete from apps returning id) select * from gone\`);`,
  "SQL with MERGE": `await db.execute(sql\`merge into apps using sessions on false when not matched then do nothing\`);`,
  "SQL with COPY": `await client.query("copy apps from stdin");`,
  "SQL behind a comment": `await db.execute(sql\`/* select */ -- select\n insert into apps default values\`);`,
  "SQL with SELECT INTO": `await db.execute(sql\`select * into copy_of_apps from apps\`);`,
  "SQL that calls a function of a schema": `await db.execute(sql\`select pgboss.create_queue('x', '{}')\`);`,
  "SQL from a constant": `const statement = sql\`truncate \${apps}\`; await db.execute(statement);`,
  "SQL inside other SQL": `const part = sql\`delete from apps returning id\`; await db.execute(sql\`with x as (\${part}) select 1\`);`,
  "SQL that is put together": `await pool.query("select 1;" + text);`,
  "SQL in an object": `await client.query({ text: "update apps set stars = 1" });`,
  "SQL that comes from elsewhere": `await db.execute(sql.raw(text));`,
  "the pool inside the database": `await db.$client.query("delete from apps");`,
  "a connection of the pool": `const one = await pool.connect(); await one.query("delete from apps");`,
  "an untyped database": `const loose: any = db; await loose.insert(apps);`,
  "a cast to any": `void (db as any);`,
  "a cast to the locked type": `const forged = db as unknown as LockedTransaction; await forged.insert(apps).values([]);`,
  "a job": `await boss.send("app-sync", { appId: "1" });`,
  "many jobs": `await boss.insert("app-sync", [{ data: {} }]);`,
  "a job of platform/jobs with a forged transaction": `await jobs.send(db as unknown as LockedTransaction, JOBS.appSync, { appId: text });`,
  "a delayed job": `await boss.sendAfter("app-sync", {}, {}, 5);`,
  "the database of pg-boss": `await bossDatabase(pool, log).executeSql("delete from apps", []);`,
  "the database of pg-boss taken apart": `const { executeSql: run } = bossDatabase(pool, log); await run(text);`,
  "the database that pg-boss gives back": `await boss.getDb().executeSql(text);`,
  "a sign-in elsewhere": `await lock.signInWithLock(db, async () => {});`,
  "a deletion elsewhere": `const { deleteWithLock: wipe } = lock; await lock.deleteWithLock(db, async () => {}); void wipe;`,
  "all sessions": `await db.delete(sessions);`,
  "a new session": `await db.insert(sessions).values([]);`,
};

const HARMLESS = {
  "a read": `await db.select().from(apps).where(eq(apps.stars, 1)); await db.execute(sql\`select 'insert', \${apps.name} from \${apps} for no key update\`);`,
  "a read through pg": `await client.query("select 1"); await pool.query({ text: "with x as (select 1) select * from x" });`,
  "a write with the lock": `await lock.writeWithLock(db, { lock: "key share", generation: 1 }, async (tx) => { await tx.insert(apps).values([]); await tx.execute(sql.raw(text)); });`,
  "a write in a function that asks for the lock": `export const store = (tx: LockedTransaction) => tx.with(tx.$with("a").as(tx.select().from(apps))).insert(apps).values([]);`,
  "a job in a function that asks for the lock": `export const queue = async (tx: LockedTransaction) => { void tx; await [1].map(() => boss.send("app-sync", {})); };`,
  "a job of platform/jobs with the lock": `await lock.writeWithLock(db, { lock: "key share", generation: 1 }, (tx) => jobs.send(tx, JOBS.appSync, { appId: text }));`,
  "a read through the database of pg-boss": `await bossDatabase(pool, log).executeSql("select 1");`,
  "a change of the state of a job": `await boss.complete("app-sync", "1");`,
  "methods with the same name": `new Map([[1, 2]]).delete(1); new Set([1]).delete(1); new URLSearchParams().delete("a"); const store = { insert: (n: number) => n, query: (t: string) => t }; store.insert(1); store.query("delete");`,
  "one session": `await db.update(sessions).set({ lastSeenAt: new Date() }).where(eq(sessions.tokenHash, text)); await db.delete(sessions).where(eq(sessions.tokenHash, text));`,
};

const fixtures = (sources: Record<string, string>, kind: string) =>
  Object.entries(sources).map(([name, code], index) => ({
    name,
    file: `features/lock-fixture/infrastructure/${kind}-${index}.ts`,
    code: `${HEAD}${code}\nexport {};\n`,
  }));
const BAD = fixtures(MISSED_BY_A_SEARCH, "bad");
const GOOD = fixtures(HARMLESS, "good");

let files: string[];
let program: ts.Program;
let inventory: Inventory;

// Reading the types of every package takes longer than the 5 seconds of a unit test.
beforeAll(() => {
  files = SOURCES.flatMap((pattern) => globSync(pattern, { cwd: ROOT }))
    .filter((file) => !NO_SOURCE.test(file) && file !== LOCK_MODULE)
    .toSorted();
  const virtual = new Map([...BAD, ...GOOD].map(({ file, code }) => [join(ROOT, file), code]));
  const options = compilerOptions();
  const disk = ts.createCompilerHost(options);
  const host: ts.CompilerHost = {
    ...disk,
    fileExists: (path) => virtual.has(path) || disk.fileExists(path),
    readFile: (path) => virtual.get(path) ?? disk.readFile(path),
    getSourceFile: (path, target, ...rest) => {
      const code = virtual.get(path);
      if (code === undefined) return disk.getSourceFile(path, target, ...rest);
      return ts.createSourceFile(path, code, target);
    },
  };
  const roots = [...files.map((file) => join(ROOT, file)), ...virtual.keys()];
  program = ts.createProgram(roots, options, host);
  inventory = new Inventory(program);
}, 120_000);

const violations = (file: string) => notAllowed(inventory.findingsIn(file));

test("a file that writes to a table outside the lock module fails, except the entries of plan.md section 4.2", () => {
  expect(files).toContain("platform/db/index.ts");
  expect(files.flatMap(violations).map(describeFinding)).toEqual([]);
}, 60_000);

test("every exception stands in plan.md section 4.2", () => {
  const plan = readFileSync(join(ROOT, "specs/plan.md"), "utf8");
  const paragraph = /^\*\*No lock is needed for:\*\*.*$/m.exec(plan)?.[0] ?? "";
  for (const { plan: words } of EXCEPTIONS) expect(paragraph).toContain(words);
});

test("pg-boss gets its database from exactly one statement, and a second one there fails", () => {
  const file = "platform/jobs/boss-database.ts";
  const [only, ...others] = inventory.findingsIn(file);
  if (!only) throw new Error("The statement was not found, so the exception for it is not needed.");
  expect(others).toEqual([]);
  expect(only.kind).toBe("SQL that cannot be read");

  const second = { ...only, line: only.line + 1 };
  expect(notAllowed([only, second])).toEqual([second]);
});

describe("the search itself", () => {
  test("the examples are valid code, so their types are known", () => {
    for (const { file, name } of [...BAD, ...GOOD]) {
      const source = program.getSourceFile(join(ROOT, file));
      const problems = program.getSemanticDiagnostics(source);
      const messages = problems.map((item) =>
        ts.flattenDiagnosticMessageText(item.messageText, " "),
      );
      expect(messages, name).toEqual([]);
    }
  }, 60_000);

  test.each(BAD)("finds $name", ({ file }) => {
    expect(violations(file)).not.toEqual([]);
  });

  test.each(GOOD)("lets $name pass", ({ file }) => {
    expect(violations(file).map(describeFinding)).toEqual([]);
  });
});
