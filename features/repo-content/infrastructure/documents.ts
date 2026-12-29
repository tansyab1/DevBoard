import "server-only";
import { and, eq, inArray, isNotNull, like, sql, type SQL } from "drizzle-orm";
import type { PgColumn } from "drizzle-orm/pg-core";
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
  type RepositoryOptions,
} from "@/platform/github/graphql/repository";
import { readBlob } from "@/platform/github/reads";
import {
  MAX_SOURCE_BYTES,
  renderMarkdown,
  RENDERER_VERSION,
  type MarkdownWarning,
  type RepositoryFile,
} from "@/platform/markdown";

/*
 * The known files of a repository (ADR-0005) and their HTML (ADR-0006). A sync reads and renders outside of
 * the transaction, so that no lock waits for GitHub or for a parser, and writes inside it.
 */

type Row = typeof repoDocuments.$inferSelect;
type Rendered = Pick<Row, "html" | "rendererVersion" | "warningCode">;
type StoredFile = Rendered & Pick<Row, "path" | "blobSha" | "byteSize" | "source">;

/** What `storeDocuments()` writes about one app. A file that is in none of the lists stays as it is. */
export interface PreparedDocuments {
  readonly appId: string;
  /** Every file that the repository has, also one that did not change: another sync can have replaced it. */
  readonly documents: readonly StoredFile[];
  /** Paths where the repository has no file. */
  readonly gone?: readonly string[];
  /** New HTML for stored files. It is written only if the file is still this one. */
  readonly rendered?: readonly (Rendered & Pick<Row, "path" | "blobSha">)[];
  /** New HTML for the notes of stored releases. It is written only if the notes are still these. */
  readonly notes?: readonly (Rendered & { readonly releaseId: number; readonly source: string })[];
}

export interface PrepareOptions extends RepositoryOptions {
  readonly appId: string;
  /** What `readDefaultBranch()` gave in this sync, or `null` if it was not read, because nobody pushed. */
  readonly branch: Pick<DefaultBranch, "lastCommit" | "files"> | null;
}

const isMarkdown = (path: string): boolean => path.endsWith(".md");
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
  const files = branch
    ? await prepareFiles(db, gateway, options, branch)
    : { documents: [], rendered: await renderStoredFiles(db, options) };
  return { appId, ...files, notes: await renderStoredNotes(db, options) };
}

async function prepareFiles(
  db: Database,
  gateway: GithubGateway,
  options: PrepareOptions,
  { files, lastCommit }: NonNullable<PrepareOptions["branch"]>,
): Promise<Pick<PreparedDocuments, "documents" | "gone">> {
  const rows = await db.select().from(repoDocuments).where(eq(repoDocuments.appId, options.appId));
  const stored = new Map(rows.map((row) => [row.path, row]));
  const ref = lastCommit?.sha ?? DEFAULT_BRANCH;
  const documents: StoredFile[] = [];
  const gone: string[] = [];
  // One after the other, as GitHub recommends.
  for (const path of KNOWN_PATHS) {
    const file = files[path];
    if (file === null) gone.push(path);
    else documents.push(await prepareFile(gateway, options, { path, ref, file }, stored.get(path)));
  }
  return { documents, gone };
}

async function prepareFile(
  gateway: GithubGateway,
  options: PrepareOptions,
  { path, ref, file }: { readonly path: string; readonly ref: string; readonly file: KnownFile },
  stored: Row | undefined,
): Promise<StoredFile> {
  const identity = { path, blobSha: file.sha, byteSize: file.byteSize };
  if (!file.isText) {
    // A link is never followed. No approved text names it or a binary file, so it cannot be processed.
    const warningCode = file.byteSize > MAX_SOURCE_BYTES ? "too_large" : "failed";
    return { ...identity, source: null, html: null, rendererVersion: null, warningCode };
  }
  const isKnown = stored?.blobSha === file.sha && !lacksDownload(stored);
  const isCurrent = !isMarkdown(path) || stored?.rendererVersion === RENDERER_VERSION;
  if (isKnown && (isCurrent || stored.source === null)) return stored;

  const read = isKnown ? stored : await download(gateway, options, file);
  if (read.source === null || !isMarkdown(path)) {
    const { source, warningCode } = read;
    return { ...identity, source, html: null, rendererVersion: null, warningCode };
  }
  return {
    ...identity,
    source: read.source,
    ...(await render(read.source, options, { ref, path })),
  };
}

/** A download that failed is tried again whenever the files are read. One over 1 MB has nothing to try. */
const lacksDownload = ({ source, warningCode }: Row): boolean =>
  source === null && warningCode !== ("too_large" satisfies MarkdownWarning);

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
): Promise<{ readonly source: string | null; readonly warningCode: MarkdownWarning | null }> {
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

/** The version is kept for a failure too, so that only another version tries again. */
async function render(
  source: string,
  { repository: { owner, name } }: PrepareOptions,
  place: Pick<RepositoryFile, "ref" | "path">,
): Promise<Rendered> {
  const result = await renderMarkdown(source, { owner, repo: name, ...place });
  return {
    html: result.ok ? result.html : null,
    rendererVersion: RENDERER_VERSION,
    warningCode: result.ok ? null : result.code,
  };
}

async function renderStoredFiles(
  db: Database,
  options: PrepareOptions,
): Promise<PreparedDocuments["rendered"]> {
  const { appId, path, blobSha, source, rendererVersion } = repoDocuments;
  const rows = await db
    .select({ path, blobSha, source: sql<string>`${source}` })
    .from(repoDocuments)
    .where(
      and(
        eq(appId, options.appId),
        like(path, "%.md"),
        isNotNull(source),
        isOutdated(rendererVersion),
      ),
    );
  const rendered = [];
  for (const { source: text, ...row } of rows) {
    const place = { ref: DEFAULT_BRANCH, path: row.path };
    rendered.push({ ...row, ...(await render(text, options, place)) });
  }
  return rendered;
}

async function renderStoredNotes(
  db: Database,
  options: PrepareOptions,
): Promise<PreparedDocuments["notes"]> {
  const { appId, githubReleaseId, tag, notesSource, rendererVersion } = releases;
  const rows = await db
    .select({ releaseId: githubReleaseId, ref: tag, source: sql<string>`${notesSource}` })
    .from(releases)
    .where(and(eq(appId, options.appId), isNotNull(notesSource), isOutdated(rendererVersion)));
  const notes = [];
  for (const { ref, ...row } of rows) {
    notes.push({ ...row, ...(await render(row.source, options, { ref, path: "" })) });
  }
  return notes;
}

/**
 * Writes the files of one app in the transaction of the store, and opens none itself. The caller has locked
 * the row of the app, and has written its releases. Gives the number of files that were written or deleted.
 */
export async function storeDocuments(
  transaction: LockedTransaction,
  { appId, documents, gone = [], rendered = [], notes = [] }: PreparedDocuments,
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

  const changed = documents.filter((file) => !isSame(file, stored.get(file.path)));
  await upsertFiles(transaction, appId, changed);

  const outdated = rendered.filter((file) => stored.get(file.path)?.blobSha === file.blobSha);
  for (const { path: name, html, ...made } of outdated) {
    await transaction
      .update(repoDocuments)
      .set({ html, rendererVersion: made.rendererVersion, warningCode: made.warningCode })
      .where(and(isOfApp, eq(path, name)));
  }
  await storeNotes(transaction, appId, notes);
  return deleted.length + changed.length + outdated.length;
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

/** The stored files of an app, for its page. Only the pipeline writes `html`, so it is safe for `Prose`. */
export async function readDocuments(db: Pick<Database, "select">, appId: string) {
  const { path, byteSize, source, html, warningCode } = repoDocuments;
  const rows = await db
    .select({ path, byteSize, source, html, warningCode })
    .from(repoDocuments)
    .where(eq(repoDocuments.appId, appId));
  return rows.map((row) => ({ ...row, html: row.html as SanitisedHtml | null }));
}
