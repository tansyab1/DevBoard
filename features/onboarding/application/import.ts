import "server-only";
import { and, asc, eq, inArray, notExists, sql, type SQL } from "drizzle-orm";
import { startSyncRun } from "@/features/sync/application";
import type { Database } from "@/platform/db";
import {
  readInstanceState,
  type LockedTransaction,
  type writeWithLock,
} from "@/platform/db/instance-lock";
import {
  apps,
  excludedRepositories,
  githubConnection,
  grantedRepositories,
  instanceState,
} from "@/platform/db/schema";
import type { components } from "@/platform/http/api-types.gen";
import { JOBS, type Jobs } from "@/platform/jobs";

type Schemas = components["schemas"];
type Choices = Schemas["ImportStart"];
type Transaction = LockedTransaction<"no key update">;
type Reader = Pick<Database, "select">;

/** The rules of `features/sync/domain/slots.ts`, which the callers in `app/` and `worker/` hand in. */
interface SlotRules {
  readonly slotOfApp: (number: number) => number;
  readonly nextSlot: (sync: {
    readonly syncSlot: number;
    readonly intervalMinutes: number;
    readonly startedAt: Date;
    readonly endedAt: Date;
  }) => Date;
}

const NOW = sql`clock_timestamp()`.mapWith(apps.nextSyncAt);

// --- What is granted -----------------------------------------------------------------------------

const count = (condition?: SQL) =>
  sql`count(*) filter (where ${condition ?? sql`true`})`.mapWith(Number);

/** The exclusion always wins. A purge deletes the grant too, so this is a second check. */
const isNotPurged = (db: Reader) =>
  notExists(
    db
      .select({ one: sql`1` })
      .from(excludedRepositories)
      .where(eq(excludedRepositories.githubRepoId, grantedRepositories.githubRepoId)),
  );

/** A hidden app stays hidden, so no import brings its repository. */
const isNotHidden = (db: Reader) =>
  notExists(
    db
      .select({ one: sql`1` })
      .from(apps)
      .where(
        and(eq(apps.githubRepoId, grantedRepositories.githubRepoId), eq(apps.visibility, "hidden")),
      ),
  );

const isChosen = (db: Reader, { includeForks, includeArchived }: Choices) =>
  and(
    isNotPurged(db),
    includeForks ? undefined : eq(grantedRepositories.isFork, false),
    includeArchived ? undefined : eq(grantedRepositories.isArchived, false),
  );

/** Only a connection that works. With any other one, no sync of an import could get a token. */
async function isConnected(db: Reader): Promise<boolean> {
  const [found] = await db.select({ status: githubConnection.status }).from(githubConnection);
  return found?.status === "connected";
}

/**
 * What an import with these choices would bring. A fork that is archived too counts as a fork only, so the
 * numbers add up to `granted`, which holds no purged repository and no hidden app. `null` without a connection that works.
 */
export async function readImportPreview(
  db: Reader,
  choices: Choices,
): Promise<{ readonly data: Schemas["ImportPreview"]; readonly serverTime: Date } | null> {
  if (!(await isConnected(db))) return null;
  const { isFork, isArchived } = grantedRepositories;
  const isLeftOut = choices.includeForks ? sql`false` : sql`${isFork}`;
  const [found] = await db
    .select({
      willImport: count(isChosen(db, choices)),
      granted: count(),
      excludedForks: count(isLeftOut),
      excludedArchived: count(
        choices.includeArchived ? sql`false` : sql`${isArchived} and not ${isLeftOut}`,
      ),
      purged: sql`(select count(*) from ${excludedRepositories})`.mapWith(Number),
      serverTime: NOW,
    })
    .from(grantedRepositories)
    .where(and(isNotPurged(db), isNotHidden(db)));
  const { serverTime, ...data } = existing(found);
  return { data, serverTime };
}

// --- New apps ------------------------------------------------------------------------------------

/** For a row that is always there, such as the one of `instance_state` under its lock. */
export function existing<T>(row: T | null | undefined): T {
  if (row === null || row === undefined) throw new Error("A row that is always there is missing.");
  return row;
}

/** One statement can have 65,535 parameters. */
const BATCH = 1_000;

/** GitHub gives `owner/name`, and neither part can have a slash. */
function partsOf(fullName: string): { readonly ownerLogin: string; readonly name: string } {
  const [ownerLogin = "", name = ""] = fullName.split("/");
  return { ownerLogin, name };
}

/**
 * Stores an app for each granted repository that fits the choices and has none, not even a hidden one. The
 * grants and the exclusions are read here, under the lock, so what a purge or an uninstallation has deleted
 * does not come back. The numbers of the slots come from the row that is locked, so no two apps get the same.
 *
 * A repository whose name another app still has is left out. The next reconcile corrects the names and then
 * finds it again, because it asks for what is missing and not for what is new.
 */
async function storeNewApps(
  tx: Transaction,
  choices: Choices,
  { slotOfApp: slotOf, dueAt }: Pick<SlotRules, "slotOfApp"> & { dueAt: (slot: DueInput) => Date },
): Promise<void> {
  const holder = tx
    .select({ one: sql`1` })
    .from(apps)
    .where(
      sql`${apps.githubRepoId} = ${grantedRepositories.githubRepoId}
        or lower(${apps.ownerLogin} || '/' || ${apps.name}) = lower(${grantedRepositories.fullName})`,
    );
  const missing = await tx
    .select()
    .from(grantedRepositories)
    .where(and(isChosen(tx, choices), notExists(holder)))
    .orderBy(asc(grantedRepositories.githubRepoId));
  if (missing.length === 0) return;

  const [instance] = await tx
    .update(instanceState)
    .set({ nextSlotNumber: sql`${instanceState.nextSlotNumber} + ${missing.length}` })
    .returning({
      next: instanceState.nextSlotNumber,
      intervalMinutes: instanceState.syncIntervalMinutes,
      now: NOW,
    });
  const { next, intervalMinutes, now } = existing(instance);
  const first = next - missing.length;
  const values = missing.map(({ githubRepoId, fullName, isPrivate, isArchived }, index) => {
    const syncSlot = slotOf(first + index);
    const nextSyncAt = dueAt({ syncSlot, intervalMinutes, now });
    return { githubRepoId, ...partsOf(fullName), isPrivate, isArchived, syncSlot, nextSyncAt };
  });
  // A sync can store a new name at this moment, and the grants can hold a name twice.
  for (let start = 0; start < values.length; start += BATCH) {
    await tx
      .insert(apps)
      .values(values.slice(start, start + BATCH))
      .onConflictDoNothing();
  }
}

interface DueInput {
  readonly syncSlot: number;
  readonly intervalMinutes: number;
  readonly now: Date;
}

// --- The import ----------------------------------------------------------------------------------

interface ImportDependencies<Run> extends SlotRules {
  readonly database: Database;
  readonly write: typeof writeWithLock;
  readonly jobs: Pick<Jobs, "send">;
  /** The run as the API shows it. */
  readonly readRun: (tx: Transaction, runId: string) => Promise<Run | null>;
}

type ImportOutcome<Run> =
  | { readonly kind: "started" | "running"; readonly run: Run }
  /** No repository fits the choices. Nothing was stored. */
  | { readonly kind: "nothing_to_import" }
  | { readonly kind: "not_connected" }
  /** Everything was deleted since `generation` was read. */
  | { readonly kind: "refused" };

/**
 * "Start import" (R-005): apps with their slots, a run with an item for each, their jobs, the saved choices and
 * the status `active`, all or nothing. An import that is still running is returned, and nothing changes.
 *
 * The run holds every visible app that fits the choices, also one that was imported before, as the preview
 * counts them.
 */
export function createStartImport<Run>(dependencies: ImportDependencies<Run>) {
  const { database, write, jobs, readRun, slotOfApp: slotOf, nextSlot: next } = dependencies;

  async function start(tx: Transaction, choices: Choices): Promise<ImportOutcome<Run>> {
    if (!(await isConnected(tx))) return { kind: "not_connected" };
    // Before any app is stored, because an app that is stored now would be in no run.
    const running = await startSyncRun(tx, { kind: "import", appIds: [] });
    if (running) return { kind: "running", run: existing(await readRun(tx, running.runId)) };

    // The import syncs these now, so they only wait for the slot after that.
    const dueAt = ({ now, ...slot }: DueInput) => next({ ...slot, startedAt: now, endedAt: now });
    await storeNewApps(tx, choices, { slotOfApp: slotOf, dueAt });
    const started = await startSyncRun(tx, {
      kind: "import",
      appIds: await chosenApps(tx, choices),
    });
    if (!started) return { kind: "nothing_to_import" };
    await tx.update(instanceState).set({ ...choices, status: "active" });
    // Last, and in the order of the app IDs (plan.md §4.2).
    for (const appId of started.appIds) {
      await jobs.send(tx, JOBS.appSync, { appId }, { priority: "import" });
    }
    // The stored list can be one interval old (ADR-0004).
    await jobs.send(tx, JOBS.installationReconcile, null);
    return { kind: "started", run: existing(await readRun(tx, started.runId)) };
  }

  return async (generation: number, choices: Choices): Promise<ImportOutcome<Run>> => {
    const lock = { lock: "no key update", generation } as const;
    const written = await write(database, lock, (tx) => start(tx, choices));
    return written.outcome === "written" ? written.value : { kind: "refused" };
  };
}

async function chosenApps(tx: Transaction, choices: Choices): Promise<readonly string[]> {
  const chosen = tx
    .select({ id: grantedRepositories.githubRepoId })
    .from(grantedRepositories)
    .where(isChosen(tx, choices));
  const found = await tx
    .select({ id: apps.id })
    .from(apps)
    .where(inArray(apps.githubRepoId, chosen));
  return found.map(({ id }) => id);
}

// --- Later grants --------------------------------------------------------------------------------

interface LaterDependencies extends Pick<SlotRules, "slotOfApp"> {
  readonly database: Database;
  readonly write: typeof writeWithLock;
}

/**
 * Stores the apps of repositories that were granted after the first import, by the saved choices (R-006).
 * Called after every reconcile. It asks the database for what is missing, so what one run leaves undone,
 * because the worker was killed, is found by the next one.
 *
 * The apps are due at once, and the tick starts their first sync. So there is no job that could be lost.
 */
export async function importLaterGrants({
  database,
  write,
  slotOfApp: slotOf,
}: LaterDependencies): Promise<void> {
  const { status, dataGeneration: generation } = await readInstanceState(database);
  // Before the first import the owner has not chosen yet.
  if (status !== "active") return;
  await write(database, { lock: "no key update", generation }, async (tx) => {
    if (!(await isConnected(tx))) return;
    const [choices] = await tx
      .select({
        includeForks: instanceState.includeForks,
        includeArchived: instanceState.includeArchived,
      })
      .from(instanceState);
    await storeNewApps(tx, existing(choices), { slotOfApp: slotOf, dueAt: ({ now }) => now });
  });
}
