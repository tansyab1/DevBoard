import "server-only";
import { and, desc, eq, inArray, isNotNull, isNull, like, or, sql, type SQL } from "drizzle-orm";
import type { PgColumn } from "drizzle-orm/pg-core";
import { parse as parseToml } from "smol-toml";
import { z } from "zod";
import type { SanitisedHtml } from "@/lib/sanitised-html";
import type { Database } from "@/platform/db";
import type { LockedTransaction } from "@/platform/db/instance-lock";
import { releases, repoDocuments } from "@/platform/db/schema";
import { GatewayError, type GatewayErrorCode, type GithubGateway } from "@/platform/github/gateway";
import {
  KNOWN_PATHS,
  requireRepository,
  type DefaultBranch,
  type KnownFile,
  type KnownPath,
  type RepositoryOptions,
} from "@/platform/github/graphql/repository";
import { readBlob } from "@/platform/github/reads";
import {
  inTurn,
  isSettled,
  MAX_SOURCE_BYTES,
  renderMarkdown,
  RENDERER_VERSION,
  SAFE_SINCE_VERSION,
  wasLeft,
  type MarkdownWarning,
  type ParseBudget,
  type RepositoryFile,
} from "@/platform/markdown";
import { CONFIG_VERSION, keepConfig } from "../domain/devboard-config";

/*
 * The known files of a repository (ADR-0005) and their HTML (ADR-0006). A sync reads and renders outside of
 * the transaction, so that no lock waits for GitHub or for a parser, and writes inside it.
 */

type Row = typeof repoDocuments.$inferSelect;
type Rendered = Pick<Row, "html" | "rendererVersion" | "warningCode">;
type Processed = Rendered & Pick<Row, "source">;
type StoredFile = Processed & Pick<Row, "path" | "blobSha" | "byteSize">;

/** What `storeDocuments()` writes about one app. A file that is in none of the lists stays as it is. */
export interface PreparedDocuments {
  readonly appId: string;
  /** Every file that the repository has, also one that did not change: another sync can have replaced it. */
  readonly documents: readonly StoredFile[];
  /** Paths where the repository has no file. */
  readonly gone?: readonly string[];
  /** What was made anew of stored texts. It is written only if the file is still this one. */
  readonly remade?: readonly (Processed & Pick<Row, "path" | "blobSha">)[];
  /** New HTML for the notes of stored releases. It is written only if the notes are still these. */
  readonly notes?: readonly (Rendered & { readonly releaseId: number; readonly source: string })[];
  /** The HTML of every file was made anew, although its SHA and its version are the same. */
  readonly isMoved?: boolean;
  /**
   * Parses the files that have to wait for new notes, if there is time left. The caller calls it when the store has
   * parsed these. Until then, such a file is stored as one that nobody has parsed yet.
   */
  readonly finish?: () => Promise<PreparedDocuments>;
}

export interface PrepareOptions extends RepositoryOptions {
  readonly appId: string;
  /** What `readDefaultBranch()` gave in this sync, or `null` if it was not read, because nobody pushed. */
  readonly branch: Pick<DefaultBranch, "lastCommit" | "files"> | null;
  /** What this sync may spend on parses. A text that is left has no HTML yet, and the next sync goes on with it. */
  readonly budget?: ParseBudget;
  /** The store gets the releases anew, and makes the HTML of their notes. */
  readonly hasNewReleases?: boolean;
  /** Tries texts again whose parse failed. */
  readonly isFullPass?: boolean;
  /**
   * The repository has another owner or name than at the last sync, so the links in all stored HTML are old. Then
   * `branch` is there, because the repository has changed.
   */
  readonly isMoved?: boolean;
}

const isMarkdown = (path: string): boolean => path.endsWith(".md");

/** The limit of npm. PyPI documents none. `features/packages` checks the whole form of a name. */
const MAX_NAME = 214;
const packageName = z
  .string()
  .max(MAX_NAME)
  .regex(/^\P{Cc}*$/u)
  .optional();

/** A file of which not the text is stored, but what `keep` makes of it. It never throws. */
interface Reduced {
  readonly version: number;
  readonly keep: (text: string) => Text;
}

interface Manifest {
  readonly version: number;
  /** For a parser that needs much more time or memory than the text is long. */
  readonly maxBytes?: number;
  /** Throws if the text is not in the format. */
  readonly parse: (text: string) => unknown;
  readonly fields: z.ZodObject;
}

/**
 * Files of which only these fields are stored, always as JSON (ADR-0006). A missing field is no mistake.
 * Raise `version` with every change of what is kept: the files are then fetched again, because the stored text
 * lacks what was not known before. It is stored as `renderer_version`, which is empty for a text as it was
 * read.
 */
const REDUCED: Partial<Record<KnownPath, Reduced>> = {
  ".devboard.yml": { version: CONFIG_VERSION, keep: keepConfig },
  // FR-16: the name of the npm package, unless it is private.
  "package.json": manifest({
    version: 2,
    parse: (text) => JSON.parse(text) as unknown,
    fields: z.object({ name: packageName, private: z.boolean().optional() }),
  }),
  // FR-16: the name of the PyPI package.
  "pyproject.toml": manifest({
    version: 1,
    // One dotted key of 1 MB takes 0.3 s and 300 MB. Of this size, the worst file found takes 0.1 s and 112 MB.
    maxBytes: 256 * 1_024,
    // Without the option, one number over 2^53 anywhere in the file would be an error.
    parse: (text) => parseToml(text, { integersAsBigInt: "asNeeded" }),
    fields: z.object({ project: z.object({ name: packageName }).optional() }),
  }),
};
/** NR-010 asks for a warning at 10,000 nested lists. A manifest needs fewer than ten levels. */
const DEEPEST_MANIFEST = 100;

/** The version of what is made of a file, or `null` if its text is stored as it is. */
const versionOf = (path: KnownPath): number | null =>
  isMarkdown(path) ? RENDERER_VERSION : (REDUCED[path]?.version ?? null);

/** For links in a text whose commit is not known. GitHub leads it to the default branch. */
const DEFAULT_BRANCH = "HEAD";
const isOutdated = (version: PgColumn): SQL => sql`${version} is distinct from ${RENDERER_VERSION}`;

/**
 * Reads the files whose blob SHA is new, and renders what is new or was rendered by another version of the
 * pipeline. Stored texts are rendered without a request, those of releases too (NR-010).
 *
 * One bad file gets a warning code. Any other failure fails the read, and then nothing may be stored: with
 * the new SHA, nobody would read the file again.
 */
export async function prepareDocuments(
  db: Database,
  gateway: GithubGateway,
  options: PrepareOptions,
): Promise<PreparedDocuments> {
  const { appId, branch } = options;
  const { finishFiles, ...files } = branch
    ? await prepareFiles(db, gateway, options, branch)
    : { documents: [], remade: await remakeStoredFiles(db, options), finishFiles: undefined };
  // The files come first, because more of the app page depends on them.
  const notes = options.hasNewReleases ? [] : await renderStoredNotes(db, options);
  const prepared = { appId, ...files, notes, isMoved: options.isMoved ?? false };
  if (!finishFiles) return prepared;
  const finish = async () => ({ ...prepared, documents: await finishFiles() });
  return options.hasNewReleases ? { ...prepared, finish } : finish();
}

async function prepareFiles(
  db: Database,
  gateway: GithubGateway,
  options: PrepareOptions,
  { files, lastCommit }: NonNullable<PrepareOptions["branch"]>,
): Promise<
  Pick<PreparedDocuments, "documents" | "gone"> & {
    /** The same files, with those parsed that have to wait for notes. */
    readonly finishFiles?: () => Promise<readonly StoredFile[]>;
  }
> {
  const rows = await db.select().from(repoDocuments).where(eq(repoDocuments.appId, options.appId));
  const stored = new Map(rows.map((row) => [row.path, row]));
  const ref = lastCommit?.sha ?? DEFAULT_BRANCH;
  const documents: StoredFile[] = [];
  const open: OpenFile[] = [];
  for (const path of KNOWN_PATHS) {
    const file = files[path];
    if (file === null) continue;
    const row = stored.get(path);
    const known = row?.blobSha === file.sha ? row : undefined;
    const settled = settledFile(path, file, known, options);
    if (settled) documents.push(settled);
    else open.push({ path, file, known });
  }
  // Those of an app whose files all change before every sync could take all the time, and its notes never have a turn.
  const notesWait = await hasLeftNotes(db, options.appId);
  const texts = await readTexts(gateway, options, open);
  // One after the other, because each Markdown file is rendered in a process of its own.
  const storedOf = ({ path }: OpenFile) => (isMarkdown(path) ? stored.get(path) : undefined);
  const inOrder = inTurn(texts, storedOf, ({ known }) => !!known?.warningCode);
  const toFile = (
    { path, file, known, text }: (typeof texts)[number],
    processed: Processed | null,
  ): StoredFile => {
    const made = processed ?? leftOver(text, options.isMoved ? undefined : known);
    return { ...made, path, blobSha: file.sha, byteSize: file.byteSize };
  };
  const process = async (some: typeof inOrder) => {
    const made: StoredFile[] = [];
    for (const one of some) {
      made.push(toFile(one, await processText(one.text, options, { path: one.path, ref })));
    }
    return made;
  };
  const mustWait = (one: OpenFile) => notesWait && isMarkdown(one.path) && !wasLeft(storedOf(one));
  const later = inOrder.filter(mustWait);
  documents.push(...(await process(inOrder.filter((one) => !mustWait(one)))));
  return {
    documents: [...documents, ...later.map((one) => toFile(one, null))],
    gone: KNOWN_PATHS.filter((path) => files[path] === null),
    ...(later.length > 0 && {
      finishFiles: async () => [...documents, ...(await process(later))],
    }),
  };
}

/** A file whose text is not processed yet. */
interface OpenFile {
  readonly path: KnownPath;
  readonly file: KnownFile;
  /** What is stored of this version of the file. */
  readonly known: Row | undefined;
}

async function hasLeftNotes(db: Database, appId: string): Promise<boolean> {
  const { notesSource, rendererVersion } = releases;
  const isLeft = and(
    eq(releases.appId, appId),
    isNotNull(notesSource),
    isOutdated(rendererVersion),
  );
  return (await db.$count(releases, isLeft)) > 0;
}

const NOT_PARSED = { html: null, rendererVersion: null, warningCode: null };
/** A text that nobody has parsed yet. What an older pipeline has made of the same text stays until then. */
const leftOver = ({ source }: Text, known: Row | undefined): Processed =>
  known && isWhole(known) ? known : { source, ...NOT_PARSED };

/** What is stored of a file that needs no text, or `null` if it needs one. */
function settledFile(
  path: KnownPath,
  file: KnownFile,
  known: Row | undefined,
  { isFullPass = false, isMoved = false }: PrepareOptions,
): StoredFile | null {
  if (file.isText) {
    const isOpen =
      isMarkdown(path) &&
      typeof known?.source === "string" &&
      (isMoved || !isSettled(known, isFullPass));
    return known && !isOpen && isDone(known, versionOf(path)) ? known : null;
  }
  // A link is never followed. No approved text names it or a binary file, so it cannot be processed.
  const warningCode = file.byteSize > MAX_SOURCE_BYTES ? "too_large" : "failed";
  const nothing = { source: null, html: null, rendererVersion: null };
  return { path, blobSha: file.sha, byteSize: file.byteSize, ...nothing, warningCode };
}

/**
 * The texts, those that are not stored all at the same time, because an import has to read many apps in 2 minutes
 * (R-005). The gateway decides how many requests run at once. The first failure ends the others, and this waits for
 * their end, so no request outlives the job.
 */
async function readTexts(
  gateway: GithubGateway,
  options: PrepareOptions,
  open: readonly OpenFile[],
): Promise<readonly (OpenFile & { readonly text: Text })[]> {
  const failures: unknown[] = [];
  const stop = new AbortController();
  const signals = [stop.signal, ...(options.signal ? [options.signal] : [])];
  const stoppable = { ...options, signal: AbortSignal.any(signals) };
  const read = async (one: OpenFile) => {
    try {
      const { known, file } = one;
      const text = known && isWhole(known) ? known : await download(gateway, stoppable, file);
      return { ...one, text };
    } catch (error) {
      failures.push(error);
      // Without the error, or each of the others would count as such a failure too.
      stop.abort();
      throw error;
    }
  };
  const reads = open.map(read);
  await Promise.allSettled(reads);
  if (failures.length > 0) throw failures[0];
  return Promise.all(reads);
}

/** A download that failed is tried again whenever the files are read. One over 1 MB has nothing to try. */
const isDone = ({ source, rendererVersion, warningCode }: Row, version: number | null): boolean =>
  source === null && rendererVersion === null
    ? warningCode === ("too_large" satisfies MarkdownWarning)
    : rendererVersion === version;

/** Whether the stored text is still the whole file. */
const isWhole = ({ path, source, rendererVersion }: Row): boolean =>
  source !== null && (isMarkdown(path) || rendererVersion === null);

type Text = Pick<Row, "source" | "warningCode">;

/** `null` if the budget is spent. */
async function processText(
  { source, warningCode }: Text,
  options: PrepareOptions,
  place: { readonly path: KnownPath; readonly ref: string },
): Promise<Processed | null> {
  if (source !== null && isMarkdown(place.path)) {
    const rendered = await render(source, options, place);
    return rendered && { source, ...rendered };
  }
  const reduced = REDUCED[place.path];
  if (source === null || !reduced)
    return { source, html: null, rendererVersion: null, warningCode };
  return { ...reduced.keep(source), html: null, rendererVersion: reduced.version };
}

function manifest(form: Manifest): Reduced {
  const keep = (text: string): Text => {
    const source = keepFields(text, form);
    return { source, warningCode: source === null ? "failed" : null };
  };
  return { version: form.version, keep };
}

/** `null` if the text does not fit. Why is not said, because the errors of the parsers quote it. */
function keepFields(text: string, { maxBytes, parse, fields }: Manifest): string | null {
  // Not `too_large`, whose text for the owner says "larger than 1 MB".
  if (maxBytes !== undefined && Buffer.byteLength(text) > maxBytes) return null;
  let value: unknown;
  try {
    value = parse(text);
  } catch {
    return null;
  }
  const checked = fields.safeParse(value);
  return checked.success && !isTooDeep(value) ? JSON.stringify(checked.data) : null;
}

/** Without recursion, because the text decides how deep it goes. */
function isTooDeep(value: unknown): boolean {
  let level: unknown[] = [value];
  for (let depth = 0; depth <= DEEPEST_MANIFEST; depth++) {
    level = level.flatMap((item) =>
      typeof item === "object" && item !== null ? (Object.values(item) as unknown[]) : [],
    );
    if (level.length === 0) return false;
  }
  return true;
}

/** What says something about the file, and not about the repository, the connection or a limit. */
const BAD_FILE: ReadonlySet<GatewayErrorCode> = new Set<GatewayErrorCode>([
  "invalid_response",
  "refused",
  "not_found",
]);

async function download(
  gateway: GithubGateway,
  options: PrepareOptions,
  { sha, byteSize }: KnownFile,
): Promise<Text> {
  try {
    const blob = await readBlob(gateway, { ...options, sha, byteSize });
    return blob.isTooLarge
      ? { source: null, warningCode: "too_large" }
      : { source: blob.text, warningCode: null };
  } catch (error) {
    if (!(error instanceof GatewayError) || !BAD_FILE.has(error.code)) throw error;
    // It can also be the repository that is gone, and then nothing is known about the file.
    if (error.code === "not_found") await requireRepository(gateway, options);
    return { source: null, warningCode: "failed" };
  }
}

/** `null` if the budget is spent. The version is kept for a failure too, see `isSettled()`. */
async function render(
  source: string,
  { repository: { owner, name }, signal, budget }: PrepareOptions,
  place: Pick<RepositoryFile, "ref" | "path">,
): Promise<Rendered | null> {
  const result = await renderMarkdown(source, { owner, repo: name, ...place }, signal, budget);
  if (!result) return null;
  return {
    html: result.ok ? result.html : null,
    rendererVersion: !result.ok && result.isUntried ? null : RENDERER_VERSION,
    warningCode: result.ok ? null : result.code,
  };
}

/** Rows of a manifest with an older version are not whole. They wait for the next read of the files. */
async function remakeStoredFiles(
  db: Database,
  options: PrepareOptions,
): Promise<PreparedDocuments["remade"]> {
  const { appId, path, blobSha, source, rendererVersion } = repoDocuments;
  const rows = await db
    .select({ path: sql<KnownPath>`${path}`, blobSha, source: sql<string>`${source}` })
    .from(repoDocuments)
    .where(
      and(
        eq(appId, options.appId),
        isNotNull(source),
        or(
          and(like(path, "%.md"), isOutdated(rendererVersion)),
          and(inArray(path, Object.keys(REDUCED)), isNull(rendererVersion)),
        ),
      ),
    );
  const remade = [];
  for (const row of rows) {
    const text = { source: row.source, warningCode: null };
    const place = { ref: DEFAULT_BRANCH, path: row.path };
    const processed = await processText(text, options, place);
    if (processed) remade.push({ ...row, ...processed });
  }
  return remade;
}

async function renderStoredNotes(
  db: Database,
  options: PrepareOptions,
): Promise<PreparedDocuments["notes"]> {
  const { appId, githubReleaseId, tag, publishedAt, notesSource, rendererVersion } = releases;
  const rows = await db
    .select({ releaseId: githubReleaseId, ref: tag, source: sql<string>`${notesSource}` })
    .from(releases)
    .where(
      and(
        eq(appId, options.appId),
        isNotNull(notesSource),
        options.isMoved ? undefined : isOutdated(rendererVersion),
      ),
    )
    .orderBy(desc(publishedAt));
  const notes = [];
  for (const { ref, ...row } of rows) {
    const rendered = await render(row.source, options, { ref, path: "" });
    if (rendered) notes.push({ ...row, ...rendered });
    else if (options.isMoved) notes.push({ ...row, ...NOT_PARSED });
  }
  return notes;
}

/**
 * Writes the files of one app in the transaction of the store, and opens none itself. The caller has locked
 * the row of the app, and has written its releases. Gives the number of files that were written or deleted.
 */
export async function storeDocuments(
  transaction: LockedTransaction,
  { appId, documents, gone = [], remade = [], notes = [], isMoved = false }: PreparedDocuments,
): Promise<number> {
  const isOfApp = eq(repoDocuments.appId, appId);
  const { path, blobSha, rendererVersion, warningCode } = repoDocuments;
  const rows = await transaction
    .select({ path, blobSha, rendererVersion, warningCode })
    .from(repoDocuments)
    .where(isOfApp);
  const stored = new Map(rows.map((row) => [row.path, row]));

  const deleted = gone.filter((name) => stored.has(name));
  await transaction.delete(repoDocuments).where(and(isOfApp, inArray(path, deleted)));

  const changed = documents.filter(
    (file) => (isMoved && isMarkdown(file.path)) || !isSame(file, stored.get(file.path)),
  );
  await upsertFiles(transaction, appId, changed);

  const outdated = remade.filter((file) => stored.get(file.path)?.blobSha === file.blobSha);
  for (const { path: name, source, html, ...made } of outdated) {
    await transaction
      .update(repoDocuments)
      .set({
        source,
        html,
        rendererVersion: made.rendererVersion,
        warningCode: made.warningCode,
      })
      .where(and(isOfApp, eq(path, name)));
  }
  await storeNotes(transaction, appId, notes);
  return deleted.length + changed.length + outdated.length;
}

/**
 * Takes the HTML of apps whose repository has another owner or name, because its links lead to the old place, which
 * can belong to a stranger now. The next sync makes it anew. Warnings stay. The caller holds the rows of the apps, as
 * every sync does that writes texts, so this waits for no other lock.
 */
export async function dropMovedHtml(
  transaction: LockedTransaction,
  appIds: readonly string[],
): Promise<void> {
  const ids = [...appIds];
  await transaction
    .update(repoDocuments)
    .set({ html: null, rendererVersion: null })
    .where(and(inArray(repoDocuments.appId, ids), isNotNull(repoDocuments.html)));
  await transaction
    .update(releases)
    .set({ notesHtml: null, rendererVersion: null })
    .where(and(inArray(releases.appId, ids), isNotNull(releases.notesHtml)));
}

const isSame = (
  file: StoredFile,
  stored: (Omit<Rendered, "html"> & Pick<Row, "blobSha">) | undefined,
) =>
  stored?.blobSha === file.blobSha &&
  stored.rendererVersion === file.rendererVersion &&
  stored.warningCode === file.warningCode;

async function upsertFiles(
  transaction: LockedTransaction,
  appId: string,
  files: readonly StoredFile[],
): Promise<void> {
  if (files.length === 0) return;
  // What was parsed belongs to the old text.
  const rows = files.map((file) => ({ ...file, appId, parsed: null }));
  await transaction
    .insert(repoDocuments)
    .values(rows)
    .onConflictDoUpdate({
      target: [repoDocuments.appId, repoDocuments.path],
      set: {
        blobSha: sql`excluded.blob_sha`,
        byteSize: sql`excluded.byte_size`,
        source: sql`excluded.source`,
        html: sql`excluded.html`,
        parsed: sql`excluded.parsed`,
        rendererVersion: sql`excluded.renderer_version`,
        warningCode: sql`excluded.warning_code`,
      },
    });
}

async function storeNotes(
  transaction: LockedTransaction,
  appId: string,
  notes: NonNullable<PreparedDocuments["notes"]>,
): Promise<void> {
  for (const { releaseId, source, html, rendererVersion, warningCode } of notes) {
    await transaction
      .update(releases)
      .set({ notesHtml: html, rendererVersion, warningCode })
      .where(
        and(
          eq(releases.appId, appId),
          eq(releases.githubReleaseId, releaseId),
          eq(releases.notesSource, source),
        ),
      );
  }
}

/**
 * What a page may show of a stored text. This is the only way out for the HTML (`tests/unit/stored-html.test.ts`):
 * one of a version with a hole counts as if nobody had parsed the text yet. A warning stays, whatever its version.
 */
export interface StoredText {
  readonly html: SanitisedHtml | null;
  readonly warningCode: string | null;
  /** The next sync processes it. A blank text is none. */
  readonly isPending: boolean;
}

function storedText({
  source,
  html,
  version,
  warning,
}: Record<"source" | "html" | "version" | "warning", PgColumn>) {
  const isSafe = sql`coalesce(${version} >= ${SAFE_SINCE_VERSION}, false)`;
  return {
    html: sql<SanitisedHtml | null>`case when ${isSafe} then ${html} end`,
    warningCode: sql<string | null>`${warning}`,
    // Only white space counts as no text (R-018). That includes the space and the mark that `\s` can miss.
    isPending: sql<boolean>`coalesce(${warning} is null and not ${isSafe} and ${source} ~ '[^\\s\\u00a0\\ufeff]', false)`,
  };
}

/** The wanted files of an app that are stored, in no order. Without their source, which can be 1 MB each. */
export async function readDocuments(
  db: Pick<Database, "select">,
  appId: string,
  paths: readonly KnownPath[],
): Promise<readonly (StoredText & { readonly path: string })[]> {
  const { path, source, html, rendererVersion: version, warningCode: warning } = repoDocuments;
  const text = storedText({ source, html, version, warning });
  // Only Markdown is processed for a page.
  const isPending = sql<boolean>`${path} like '%.md' and ${text.isPending}`;
  return db
    .select({ path, ...text, isPending })
    .from(repoDocuments)
    .where(and(eq(repoDocuments.appId, appId), inArray(path, [...paths])));
}

/** The notes of all stored releases of an app, in no order. */
export async function readReleaseNotes(
  db: Pick<Database, "select">,
  appId: string,
): Promise<readonly (StoredText & { readonly githubReleaseId: number })[]> {
  const { githubReleaseId, notesSource: source, notesHtml: html } = releases;
  const { rendererVersion: version, warningCode: warning } = releases;
  return db
    .select({ githubReleaseId, ...storedText({ source, html, version, warning }) })
    .from(releases)
    .where(eq(releases.appId, appId));
}
