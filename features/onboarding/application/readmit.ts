import "server-only";
import { asc, eq, gt, sql } from "drizzle-orm";
import { startSyncRun } from "@/features/sync/application";
import type { Database } from "@/platform/db";
import type { LockedTransaction, writeWithLock } from "@/platform/db/instance-lock";
import { excludedRepositories, syncRuns } from "@/platform/db/schema";
import type { components } from "@/platform/http/api-types.gen";
import { JOBS, type Jobs } from "@/platform/jobs";
import { existing } from "./import";

/*
 * The purged repositories (R-008). DevBoard keeps only their IDs. So the list has no names, and it does not
 * tell whether a repository still exists or is still granted.
 */

type Schemas = components["schemas"];

const NOW = sql`clock_timestamp()`.mapWith(syncRuns.startedAt);

interface ExcludedPage {
  readonly data: Schemas["ExcludedRepository"][];
  readonly serverTime: Date;
  /** Of the whole list. */
  readonly total: number;
  /** The last ID of this page, or `null` if no page follows. */
  readonly last: number | null;
}

/** The IDs above `after`, from the lowest on. */
export async function listExcluded(
  db: Pick<Database, "select">,
  { after, limit }: { readonly after: number; readonly limit: number },
): Promise<ExcludedPage> {
  const { githubRepoId } = excludedRepositories;
  const [counted] = await db
    .select({ total: sql`count(*)`.mapWith(Number), serverTime: NOW })
    .from(excludedRepositories);
  // One more than asked for tells whether a page follows.
  const found = await db
    .select({ githubRepoId })
    .from(excludedRepositories)
    .where(gt(githubRepoId, after))
    .orderBy(asc(githubRepoId))
    .limit(limit + 1);
  const ids = found.slice(0, limit).map((row) => row.githubRepoId);
  return {
    data: ids.map((id) => ({ githubRepoId: String(id) })),
    ...existing(counted),
    last: found.length > limit ? Math.max(...ids) : null,
  };
}

interface ReadmitDependencies<Run> {
  readonly database: Database;
  readonly write: typeof writeWithLock;
  readonly jobs: Pick<Jobs, "send">;
  /** The run as the API shows it. */
  readonly readRun: (tx: LockedTransaction, runId: string) => Promise<Run | null>;
}

type ReadmitOutcome<Run> =
  | { readonly kind: "readmitted"; readonly run: Run }
  | { readonly kind: "not_found" }
  /** Everything was deleted since `generation` was read. */
  | { readonly kind: "refused" };

/**
 * Takes a repository off the list. The next reconcile then finds it like one that was granted later: if it is
 * still granted, and if the saved choices of the owner take it, it is imported from scratch.
 *
 * OPEN (question 24 to the user): a fork or an archived repository should come back also if the choices leave
 * it out (R-008, ADR-0007). Without the exclusion nothing remembers that the owner asked for this one.
 */
export function createReadmit<Run>(dependencies: ReadmitDependencies<Run>) {
  const { database, write, jobs, readRun } = dependencies;

  return async (generation: number, githubRepoId: number): Promise<ReadmitOutcome<Run>> => {
    const lock = { lock: "key share", generation } as const;
    const written = await write(database, lock, async (tx) => {
      const { rowCount } = await tx
        .delete(excludedRepositories)
        .where(eq(excludedRepositories.githubRepoId, githubRepoId));
      if (rowCount === 0) return null;
      // Without apps this only looks for an import that is running.
      const active = await startSyncRun(tx, { kind: "import", appIds: [] });
      const runId = active?.runId ?? (await storeEmptyRun(tx));
      // Last (plan.md §4.2).
      await jobs.send(tx, JOBS.installationReconcile, null);
      return existing(await readRun(tx, runId));
    });
    if (written.outcome === "refused") return { kind: "refused" };
    return written.value ? { kind: "readmitted", run: written.value } : { kind: "not_found" };
  };
}

/**
 * The run that the contract wants in the answer. The app comes only with the reconcile, and an item needs an
 * app, so this run is over from the start. It is never active, so it holds up no import, no page shows its
 * progress, and it is no `import_completed`.
 *
 * The answer is thus `completed` with a total of 0. A page must not show that as "0 imported": the app arrives
 * with the next reconcile.
 */
async function storeEmptyRun(tx: LockedTransaction): Promise<string> {
  const [run] = await tx
    .insert(syncRuns)
    .values({ trigger: "import", scope: "all", status: "completed", total: 0, finishedAt: NOW })
    .returning({ id: syncRuns.id });
  return existing(run).id;
}
