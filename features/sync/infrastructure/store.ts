import "server-only";
import { and, eq, ne, sql } from "drizzle-orm";
import { dropMovedHtml } from "@/features/repo-content/application";
import type { Database } from "@/platform/db";
import { writeWithLock, type LockedTransaction } from "@/platform/db/instance-lock";
import {
  activityItems,
  apps,
  githubUsers,
  httpValidators,
  instanceState,
  milestones,
  packages,
  releases,
} from "@/platform/db/schema";
import type {
  Item,
  Milestone,
  NewestItem,
  Probed,
  Release,
  RepositoryFacts,
} from "@/platform/github/reads";
import type { Validator } from "@/platform/github/validators";
import type { JobContext } from "@/platform/jobs";
import {
  inTurn,
  isSettled,
  type ParseBudget,
  renderMarkdown,
  RENDERER_VERSION,
} from "@/platform/markdown";
import { hasMoved } from "../domain/moved";

/*
 * Stores what a sync has read about one app, all of it or nothing (ADR-0005, ADR-0007, NR-016). The guard of
 * the transaction are the values that the sync started with, so `readSyncStart()` comes before the first
 * request whose answer is stored.
 */

/** The probes that GitHub can answer with `304`. This is the whole list of names in `http_validators`. */
export type ValidatedResource = "repository" | "issues" | "releases" | "milestones";

/** An app as a sync finds it. */
export interface SyncStart {
  readonly appId: string;
  readonly githubRepoId: number;
  readonly repository: { readonly owner: string; readonly name: string };
  readonly isPrivate: boolean;
  /** By the clock of the database. It becomes `last_synced_at`. */
  readonly startedAt: Date;
  readonly lastSyncedAt: Date | null;
  readonly lastAttemptAt: Date | null;
  readonly lastFullSyncAt: Date | null;
  readonly syncGeneration: number;
  readonly dataGeneration: number;
  readonly validators: Readonly<Partial<Record<ValidatedResource, Validator>>>;
}

/** An issue or a pull request, from REST or from GraphQL. Their IDs differ, so there is none here. */
export type SyncedItem = Omit<Item, "id">;
export type ItemKey = Pick<Item, "kind" | "number">;

/** What the sync has read. A part that did not change, or is left out, stays as it is stored. */
export interface SyncResult {
  readonly repository: Probed<RepositoryFacts>;
  readonly branch?: {
    /** `null` if the repository is empty. */
    readonly lastCommitAt: Date | null;
    readonly commits: number;
    /** Without pull requests. */
    readonly openIssues: number;
  };
  readonly issues: {
    readonly probe: Probed<NewestItem | null>;
    /** The limit of the read, or `null` if it read all open items. */
    readonly changedSince: Date | null;
    /** In any state. An item that is not in here stays, because a read can lack one. */
    readonly items: readonly SyncedItem[];
    /** Items that GitHub does not have any more. Each was asked for by its number. */
    readonly gone?: readonly ItemKey[];
  };
  /** Complete: a stored release that is not in here is deleted. */
  readonly releases: Probed<readonly Release[]>;
  /** Complete: a stored milestone that is not in here is deleted. */
  readonly milestones?: Probed<readonly Milestone[]>;
}

export type StoreOutcome =
  | { readonly outcome: "stored" }
  | {
      readonly outcome: "discarded";
      readonly reason:
        /** Everything was deleted since the start. */
        | "unconfigured"
        | "old_generation"
        /** Purged, or its access was revoked. */
        | "app_gone"
        /** Now, or for a time since the start. */
        | "app_hidden"
        /** A sync that started later has already stored its result. */
        | "newer_sync"
        /** Another app still has the new name of the repository. `installation-reconcile` finds both names. */
        | "name_taken";
    };

type Transaction = LockedTransaction<"key share">;

/** For a caller without an end. */
const NO_JOB = { signal: new AbortController().signal, write: writeWithLock };

/** `null` if nothing may be synced: the app is gone or hidden, or the instance has no owner. */
export async function readSyncStart(db: Database, appId: string): Promise<SyncStart | null> {
  // One statement, so that the time and both generations belong together.
  const [found] = await db
    .select({
      githubRepoId: apps.githubRepoId,
      repository: { owner: apps.ownerLogin, name: apps.name },
      isPrivate: apps.isPrivate,
      startedAt: sql`clock_timestamp()`.mapWith(apps.lastSyncedAt),
      lastSyncedAt: apps.lastSyncedAt,
      lastAttemptAt: apps.lastAttemptAt,
      lastFullSyncAt: apps.lastFullSyncAt,
      syncGeneration: apps.syncGeneration,
      dataGeneration: instanceState.dataGeneration,
    })
    .from(apps)
    .innerJoin(instanceState, ne(instanceState.status, "unconfigured"))
    .where(and(eq(apps.id, appId), eq(apps.visibility, "visible")));
  if (!found) return null;
  const { resource, etag, lastModified } = httpValidators;
  const rows = await db
    .select({ resource, etag, lastModified })
    .from(httpValidators)
    .where(eq(httpValidators.appId, appId));
  const validators = Object.fromEntries(rows.map(({ resource: name, ...rest }) => [name, rest]));
  return { appId, ...found, validators };
}

/** The items that a full pass has to find. It asks GitHub for each missing one by its number (ADR-0005). */
export function readOpenItems(db: Database, appId: string): Promise<readonly ItemKey[]> {
  return db
    .select({ kind: activityItems.kind, number: activityItems.number })
    .from(activityItems)
    .where(and(eq(activityItems.appId, appId), eq(activityItems.state, "open")))
    .orderBy(activityItems.kind, activityItems.number);
}

/**
 * Stores the result in one transaction, or nothing of it: also after an error, and if the app or the instance
 * is not as it was at the start. `alongside` writes what belongs to other features, such as the documents, in
 * the same transaction and after the items. It must not call GitHub.
 *
 * The notes of the releases are rendered before the transaction, so that no lock waits for a parser. After the
 * end of the job, neither a parse nor the transaction goes on.
 */
export async function storeSync(
  db: Database,
  start: SyncStart,
  result: SyncResult,
  alongside: (transaction: Transaction) => Promise<void> = () => Promise.resolve(),
  job: StoreJob = NO_JOB,
): Promise<StoreOutcome> {
  const notes = await renderReleases(db, start, result, job);
  const lock = { lock: "key share", generation: start.dataGeneration } as const;
  try {
    const written = await job.write(db, lock, async (transaction): Promise<StoreOutcome> => {
      const reason = await lockApp(transaction, start, "lastSyncedAt");
      if (reason) return { outcome: "discarded", reason };
      const isMovedMeanwhile = await hasNewPlace(transaction, start, result);
      await storeApp(transaction, start, result);
      await storeItems(transaction, start.appId, result.issues);
      if (result.milestones?.isChanged) {
        await replaceMilestones(transaction, start.appId, result.milestones.data);
      }
      if (notes) await replaceReleases(transaction, start.appId, notes);
      await storeValidators(transaction, start.appId, result);
      await alongside(transaction);
      if (isMovedMeanwhile) await dropMovedHtml(transaction, [start.appId]);
      return { outcome: "stored" };
    });
    return written.outcome === "written"
      ? written.value
      : { outcome: "discarded", reason: written.reason };
  } catch (error) {
    if (isNameTaken(error)) return { outcome: "discarded", reason: "name_taken" };
    throw error;
  }
}

/**
 * Two syncs of one app come one after the other from here on, and a purge waits (ADR-0007, "Late writes").
 * `null`, or why nothing of this sync may be written. `written` is the column that takes the start of the sync
 * with this write, so it shows whether a newer sync has made the same write.
 */
export async function lockApp(
  transaction: Transaction,
  start: SyncStart,
  written: "lastSyncedAt" | "lastAttemptAt",
): Promise<"app_gone" | "app_hidden" | "newer_sync" | null> {
  const [app] = await transaction
    .select({
      visibility: apps.visibility,
      syncGeneration: apps.syncGeneration,
      time: apps[written],
    })
    .from(apps)
    .where(eq(apps.id, start.appId))
    .for("no key update");
  if (!app) return "app_gone";
  if (app.visibility === "hidden" || app.syncGeneration !== start.syncGeneration) {
    return "app_hidden";
  }
  // A time after the start is of a newer sync only if it was stored since the start. If it was there before,
  // the clock of the database was set back.
  const isStoredSince = app.time?.getTime() !== start[written]?.getTime();
  // The same result can come twice. As a failure it would count twice.
  const isNewer =
    app.time !== null &&
    (written === "lastAttemptAt" ? app.time >= start.startedAt : app.time > start.startedAt);
  return isStoredSince && isNewer ? "newer_sync" : null;
}

/**
 * Whether `installation-reconcile` has stored another owner or name since the start, and not the one that this sync
 * has read. Then the links of this sync are old, and no later sync could tell.
 */
async function hasNewPlace(
  transaction: Transaction,
  start: SyncStart,
  { repository }: SyncResult,
): Promise<boolean> {
  const [now] = await transaction
    .select({ owner: apps.ownerLogin, name: apps.name })
    .from(apps)
    .where(eq(apps.id, start.appId));
  const read = repository.isChanged ? repository.data : start.repository;
  return now !== undefined && hasMoved(start.repository, now) && hasMoved(read, now);
}

async function storeApp(
  transaction: Transaction,
  { appId, startedAt }: SyncStart,
  { repository, branch }: SyncResult,
): Promise<void> {
  const facts = repository.isChanged ? repository.data : undefined;
  await transaction
    .update(apps)
    .set({
      lastSyncedAt: startedAt,
      ...(facts && {
        ownerLogin: facts.owner,
        name: facts.name,
        isPrivate: facts.isPrivate,
        isArchived: facts.isArchived,
        description: facts.description,
        topics: [...facts.topics],
        licence: facts.licence,
        homepageUrl: facts.homepageUrl,
        stars: facts.stars,
        forks: facts.forks,
      }),
      ...(branch && {
        lastCommitAt: branch.lastCommitAt,
        commits: branch.commits,
        openIssues: branch.openIssues,
      }),
    })
    .where(eq(apps.id, appId));
  if (!facts?.isPrivate) return;
  // In the same transaction as `is_private`, so that no version of a private app is left (ADR-0006).
  const status = "private_not_checked";
  await transaction
    .update(packages)
    .set({ lookupStatus: status, latestVersion: null })
    .where(and(eq(packages.appId, appId), ne(packages.lookupStatus, status)));
}

/** GitHub gives a name to one repository, so the other app has been renamed or deleted there. */
function isNameTaken(error: unknown): boolean {
  if (!(error instanceof Error)) return false;
  return "constraint" in error ? error.constraint === "apps_full_name" : isNameTaken(error.cause);
}

/**
 * One column of the rows of a statement. As arrays, any number of rows needs one statement with few
 * parameters. The caller names the type of each.
 */
const column = <T>(rows: readonly T[], value: (row: T) => unknown) => sql.param(rows.map(value));

const keyOf = ({ kind, number }: ItemKey): string => `${kind}/${number}`;

/** GitHub numbers issues and pull requests together, but only app, kind and number are the key of a row. */
async function storeItems(
  transaction: Transaction,
  appId: string,
  { items, gone = [] }: SyncResult["issues"],
): Promise<void> {
  const found = new Map<string, SyncedItem>();
  for (const item of items) {
    const other = found.get(keyOf(item));
    if (!other || item.updatedAt >= other.updatedAt) found.set(keyOf(item), item);
  }
  const rows = [...found.values()];
  const deleted = gone.filter((item) => !found.has(keyOf(item)));
  await storePeople(transaction, rows);
  await transaction.execute(sql`
    delete from ${activityItems} using unnest(
      ${column(deleted, ({ kind }) => kind)}::text[], ${column(deleted, ({ number }) => number)}::integer[]
    ) as gone (kind, number)
    where ${activityItems.appId} = ${appId}
      and ${activityItems.kind} = gone.kind and ${activityItems.number} = gone.number`);
  // An update keeps the ID, which a dismissal refers to, and the columns that T-092 fills.
  await transaction.execute(sql`
    insert into ${activityItems} (
      app_id, kind, number, title, author_id, state, is_draft,
      opened_at, closed_at, merged_at, last_activity_at, url
    )
    select ${appId}::uuid, item.* from unnest(
      ${column(rows, ({ kind }) => kind)}::text[],
      ${column(rows, ({ number }) => number)}::integer[],
      ${column(rows, ({ title }) => title)}::text[],
      ${column(rows, ({ author }) => author?.id ?? null)}::bigint[],
      ${column(rows, ({ state }) => state)}::text[],
      ${column(rows, ({ isDraft }) => isDraft)}::boolean[],
      ${column(rows, ({ openedAt }) => openedAt)}::timestamptz[],
      ${column(rows, ({ closedAt }) => closedAt)}::timestamptz[],
      ${column(rows, ({ mergedAt }) => mergedAt)}::timestamptz[],
      ${column(rows, ({ updatedAt }) => updatedAt)}::timestamptz[],
      ${column(rows, ({ url }) => url)}::text[]
    ) as item (kind, number)
    order by item.kind, item.number
    on conflict (app_id, kind, number) do update set
      title = excluded.title, author_id = excluded.author_id, state = excluded.state,
      is_draft = excluded.is_draft, opened_at = excluded.opened_at, closed_at = excluded.closed_at,
      merged_at = excluded.merged_at, last_activity_at = excluded.last_activity_at, url = excluded.url`);
}

/**
 * The authors, in the order of their ID, so that two syncs do not deadlock. Those that are stored as they are
 * only get the lock that stops the clean-up from deleting them. Otherwise every sync with an item of the same
 * bot would wait for the one before it.
 */
async function storePeople(transaction: Transaction, items: readonly SyncedItem[]): Promise<void> {
  const people = new Map(items.flatMap(({ author }) => (author ? [[author.id, author]] : [])));
  const known = await transaction
    .select()
    .from(githubUsers)
    .where(sql`${githubUsers.githubUserId} = any(${sql.param([...people.keys()])}::bigint[])`)
    .orderBy(githubUsers.githubUserId)
    .for("key share");
  const stored = new Map(known.map((row) => [row.githubUserId, row]));
  const rows = [...people.values()].filter(({ id, login, avatarUrl, isBot }) => {
    const row = stored.get(id);
    return row?.login !== login || row.avatarUrl !== avatarUrl || row.isBot !== isBot;
  });
  await transaction.execute(sql`
    insert into ${githubUsers} (github_user_id, login, avatar_url, is_bot)
    select * from unnest(
      ${column(rows, ({ id }) => id)}::bigint[],
      ${column(rows, ({ login }) => login)}::text[],
      ${column(rows, ({ avatarUrl }) => avatarUrl)}::text[],
      ${column(rows, ({ isBot }) => isBot)}::boolean[]
    ) as person (id)
    order by person.id
    on conflict (github_user_id) do update set
      login = excluded.login, avatar_url = excluded.avatar_url, is_bot = excluded.is_bot`);
}

/** Closed issues in whole percent. It is 100 only if none is open, because S3 then shows it as complete. */
function progressOf({ openIssues, closedIssues }: Milestone): number {
  return Math.floor((100 * closedIssues) / Math.max(1, openIssues + closedIssues));
}

async function replaceMilestones(
  transaction: Transaction,
  appId: string,
  found: readonly Milestone[],
): Promise<void> {
  const rows = [...new Map(found.map((milestone) => [milestone.number, milestone])).values()];
  await transaction.delete(milestones).where(eq(milestones.appId, appId));
  await transaction.execute(sql`
    insert into ${milestones} (app_id, number, title, progress, due_on, url)
    select ${appId}::uuid, milestone.* from unnest(
      ${column(rows, ({ number }) => number)}::integer[],
      ${column(rows, ({ title }) => title)}::text[],
      ${column(rows, progressOf)}::integer[],
      ${column(rows, ({ dueOn }) => dueOn)}::timestamptz[],
      ${column(rows, ({ url }) => url)}::text[]
    ) as milestone`);
}

/** R-021 */
const KEPT_RELEASES = 10;
type ReleaseRow = Omit<typeof releases.$inferInsert, "appId">;

type Notes = Pick<ReleaseRow, "notesSource" | "notesHtml" | "rendererVersion" | "warningCode">;
type StoreJob = Pick<JobContext, "signal" | "write"> & {
  readonly budget?: ParseBudget;
  /** Tries notes again whose parse failed. */
  readonly isFullPass?: boolean;
};

/** The newest releases with their HTML, or `null` if they did not change. */
async function renderReleases(
  db: Database,
  start: SyncStart,
  { repository, releases: read }: SyncResult,
  job: StoreJob,
): Promise<readonly ReleaseRow[] | null> {
  if (!read.isChanged) return null;
  const place = repository.isChanged ? repository.data : start.repository;
  const newest = [...new Map(read.data.map((release) => [release.id, release])).values()]
    .toSorted((first, second) => second.publishedAt.getTime() - first.publishedAt.getTime())
    .slice(0, KEPT_RELEASES);
  // The links lead to the repository. After a rename or a transfer, all stored HTML has the old ones.
  const stored = await readNotes(db, start.appId);
  const isMoved = hasMoved(start.repository, place);
  const textOf = ({ tag }: Release) => {
    const notes = stored.get(tag);
    return notes && { source: notes.notesSource, rendererVersion: notes.rendererVersion };
  };
  const inOrder = inTurn(
    newest,
    textOf,
    ({ tag, notes }) => stored.get(tag)?.notesSource === notes,
  );
  const rows: ReleaseRow[] = [];
  // One after the other, so that the syncs of other apps take turns with this one.
  for (const release of inOrder) {
    rows.push({
      githubReleaseId: release.id,
      tag: release.tag,
      publishedAt: release.publishedAt,
      isPrerelease: release.isPrerelease,
      url: release.url,
      ...(await renderNotes(release, isMoved ? undefined : stored.get(release.tag), place, job)),
    });
  }
  return rows;
}

/** By the tag, which is a part of the HTML: the links of the notes lead to it. */
async function readNotes(db: Database, appId: string): Promise<ReadonlyMap<string, Notes>> {
  const { tag, notesSource, notesHtml, rendererVersion, warningCode } = releases;
  const rows = await db
    .select({ tag, notes: { notesSource, notesHtml, rendererVersion, warningCode } })
    .from(releases)
    .where(eq(releases.appId, appId));
  return new Map(rows.map((row) => [row.tag, row.notes]));
}

/**
 * The version is kept for a failure too, see `isSettled()`. Without time for the notes, they stay as they are, and
 * new ones have only their source. The next sync goes on with both.
 */
async function renderNotes(
  { tag, notes, areNotesTooLarge }: Release,
  stored: Notes | undefined,
  { owner, name }: { readonly owner: string; readonly name: string },
  { signal, budget, isFullPass = false }: StoreJob,
): Promise<Notes> {
  const none = { notesSource: notes, notesHtml: null, rendererVersion: null, warningCode: null };
  if (notes === null) return areNotesTooLarge ? { ...none, warningCode: "too_large" } : none;
  const known = stored?.notesSource === notes ? stored : undefined;
  if (known && isSettled(known, isFullPass)) return known;
  const place = { owner, repo: name, ref: tag, path: "" };
  const rendered = await renderMarkdown(notes, place, signal, budget);
  if (!rendered) return known ?? none;
  return {
    notesSource: notes,
    notesHtml: rendered.ok ? rendered.html : null,
    rendererVersion: !rendered.ok && rendered.isUntried ? null : RENDERER_VERSION,
    warningCode: rendered.ok ? null : rendered.code,
  };
}

async function replaceReleases(
  transaction: Transaction,
  appId: string,
  rows: readonly ReleaseRow[],
): Promise<void> {
  await transaction.delete(releases).where(eq(releases.appId, appId));
  if (rows.length === 0) return;
  await transaction.insert(releases).values(rows.map((row) => ({ ...row, appId })));
}

/**
 * GraphQL can be behind REST. Then the read lacks what the probe has seen, and its validator would hide that
 * from the next sync. Without it, the next sync reads again (ADR-0005).
 */
function hasNewest({ probe, items, changedSince }: SyncResult["issues"]): boolean {
  const newest = probe.isChanged ? probe.data : null;
  if (!newest || (changedSince && newest.updatedAt <= changedSince)) return true;
  return items.some(
    ({ number, updatedAt }) => number === newest.number && updatedAt >= newest.updatedAt,
  );
}

/** An answer without a validator empties the stored one, which belongs to older data. */
async function storeValidators(
  transaction: Transaction,
  appId: string,
  result: SyncResult,
): Promise<void> {
  const { repository, issues, releases: releaseList, milestones: milestoneList } = result;
  const probes: Readonly<Record<ValidatedResource, Probed<unknown> | undefined>> = {
    repository,
    issues: hasNewest(issues) ? issues.probe : undefined,
    releases: releaseList,
    milestones: milestoneList,
  };
  const rows = Object.entries(probes).flatMap(([resource, probe]) =>
    probe?.isChanged ? [{ appId, resource, ...probe.validator }] : [],
  );
  if (rows.length === 0) return;
  await transaction
    .insert(httpValidators)
    .values(rows)
    .onConflictDoUpdate({
      target: [httpValidators.appId, httpValidators.resource],
      set: { etag: sql`excluded.etag`, lastModified: sql`excluded.last_modified` },
    });
}
