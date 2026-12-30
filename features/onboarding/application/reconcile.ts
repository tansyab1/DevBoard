import "server-only";
import type { KeyObject } from "node:crypto";
import { asc, eq, inArray, sql } from "drizzle-orm";
import { z } from "zod";
import { dropMovedHtml } from "@/features/repo-content/application";
import { recordUsageEvent } from "@/features/usage/application";
import type { Config } from "@/platform/config";
import type { Database } from "@/platform/db";
import {
  readInstanceState,
  type LockedTransaction,
  type writeWithLock,
} from "@/platform/db/instance-lock";
import { describeError } from "@/platform/db/migration-error";
import {
  apps,
  excludedRepositories,
  githubConnection,
  grantedRepositories,
} from "@/platform/db/schema";
import { signAppJwt } from "@/platform/github/app-jwt";
import { GatewayError, type Changed, type GithubGateway } from "@/platform/github/gateway";
import { readInstallationRepositories, type RepositoryFacts } from "@/platform/github/reads";
import { hasOnlyReadPermissions, TokenError } from "@/platform/github/tokens";
import type { Logger } from "@/platform/logging";

/*
 * Compares what GitHub grants with what is stored (R-003, R-006, ADR-0002, ADR-0007). It deletes data without
 * a click of the owner, so it does that only after two complete lists, or after two `404` for the installation
 * while GitHub knows the App and the owner has no other installation. Every other end of a request leaves the data as it is, and the next run, one
 * interval later, begins anew.
 */

type Transaction = LockedTransaction<"no key update">;

export interface ReconcileDependencies {
  readonly database: Database;
  readonly gateway: GithubGateway;
  readonly config: Pick<Config<"worker">, "githubAppId" | "ownerGithubId">;
  readonly appKey: KeyObject;
  readonly log: Pick<Logger, "warn">;
  /** The date in milliseconds. */
  readonly now: () => number;
  readonly wait: (ms: number, signal: AbortSignal) => Promise<void>;
  /** Both are of `portfolio`. A purge deletes with them too. */
  readonly deleteAppData: (tx: Transaction, input: { readonly appId: string }) => Promise<boolean>;
  readonly deleteUnusedPeople: (db: Database) => Promise<void>;
}

export interface ReconcileJob {
  readonly signal: AbortSignal;
  /** Of the job: it refuses once `signal` has ended the work. */
  readonly write: typeof writeWithLock;
}

interface Run extends ReconcileDependencies, ReconcileJob {
  /** `data_generation` from before the first request. */
  readonly generation: number;
}

export const createReconcile =
  (dependencies: ReconcileDependencies) =>
  async (job: ReconcileJob): Promise<void> => {
    const { status, dataGeneration } = await readInstanceState(dependencies.database);
    if (status === "unconfigured") return;
    const run = { ...dependencies, ...job, generation: dataGeneration };
    // Before the first request, so that an outage of GitHub does not hold it up (ADR-0007).
    await cleanUpPeople(run);
    try {
      if (await reconcile(run)) await cleanUpPeople(run);
    } catch (error) {
      if (!(error instanceof GatewayError || error instanceof TokenError)) throw error;
      run.log.warn("installation-reconcile ended early", { code: error.code });
    }
  };

/** It can fail when a sync begins to refer to such a person. The next run tries again. */
async function cleanUpPeople({ database, deleteUnusedPeople, log }: Run): Promise<void> {
  try {
    await deleteUnusedPeople(database);
  } catch (error) {
    // Only the code, because the statement and its details are not for the log.
    log.warn("unused people were not deleted", { reason: describeError(error) });
  }
}

/** `true` if the data of an app was deleted. */
async function reconcile(run: Run): Promise<boolean> {
  const [stored] = await run.database
    .select({ id: githubConnection.installationId })
    .from(githubConnection);
  const installation = await findInstallation(run, stored?.id ?? null);
  if (installation === "uninstalled") return deleteEveryApp(run);

  // The token module reads the ID and the status from the database, so they come before the first token.
  const status = statusOf(installation);
  const isStored = await storeConnection(run, installation, status);
  if (!isStored || !installation || status !== "connected") return false;

  const { listed, revoked } = await readGrants(run);
  const hasDeleted = await deleteRevokedApps(run, revoked);
  const isOwn = ({ owner }: RepositoryFacts) => isSame(owner, installation.account.login);
  await write(run, async (tx) => {
    await storeGrants(tx, listed.filter(isOwn), revoked);
    await storeNames(tx, listed);
  });
  return hasDeleted;
}

/** `false` if everything was deleted since the start of the run. */
async function write(run: Run, work: (tx: Transaction) => Promise<unknown>): Promise<boolean> {
  const { database, generation } = run;
  const written = await run.write(database, { lock: "no key update", generation }, work);
  return written.outcome === "written";
}

const isSame = (one: string, other: string) => one.toLowerCase() === other.toLowerCase();

// --- The installation ----------------------------------------------------------------------------

const PAGE_SIZE = 100;
/** A private App has one installation. The limit is for links that never end. */
const MOST_PAGES = 10;
/** Between the two `404`, so that one short fault at GitHub does not cause both. */
const SECOND_LOOK_MS = 5_000;

const accountSchema = z.looseObject({ id: z.int().positive(), login: z.string().min(1) });
const installationSchema = z.looseObject({
  id: z.int().positive(),
  account: accountSchema,
  repository_selection: z.enum(["all", "selected"]),
  /** Without readable permissions the check has failed, and the status stays (R-003). */
  permissions: z.record(z.string(), z.string()),
  suspended_at: z.string().nullish(),
});
type Installation = Readonly<z.infer<typeof installationSchema>>;

/** The JWT is for one request. With `excess_permissions` there is no token that could ask (ADR-0002). */
const askAsApp = async ({ config, appKey, now, signal }: Run) => ({
  purpose: "reconcile" as const,
  signal,
  credential: await signAppJwt(config.githubAppId, appKey, now()),
});

/**
 * The one of the owner, `undefined` if there is none, or `uninstalled` if the stored one is gone for certain.
 * Only the ID of its account says whose it is.
 */
async function findInstallation(
  run: Run,
  storedId: number | null,
): Promise<Installation | "uninstalled" | undefined> {
  if (storedId === null) return searchInstallation(run);
  const first = await readInstallation(run, storedId);
  const found = first === "uninstalled" ? await lookAgain(run, storedId) : first;
  if (found === "uninstalled" || isOfOwner(run, found)) return found;
  return searchInstallation(run);
}

const isOfOwner = ({ config }: Run, { account }: Installation) =>
  account.id === config.ownerGithubId;

/**
 * After a `404` for the stored installation. One failed request never deletes data (ADR-0007), so it takes a
 * second one.
 *
 * OPEN (question 17 to the user): an App that was reinstalled has a new installation, and this counts as access
 * that goes on. Then the two lists decide about each repository. The last search is for one that came back during
 * the wait. To delete everything instead, remove both searches.
 */
async function lookAgain(run: Run, storedId: number): Promise<Installation | "uninstalled"> {
  const reinstalled = await searchInstallation(run);
  if (reinstalled) return reinstalled;
  await run.wait(SECOND_LOOK_MS, run.signal);
  const second = await readInstallation(run, storedId);
  return second === "uninstalled" ? ((await searchInstallation(run)) ?? second) : second;
}

async function readInstallation(run: Run, id: number): Promise<Installation | "uninstalled"> {
  try {
    const { data } = await run.gateway.rest({
      ...(await askAsApp(run)),
      route: "GET /app/installations/{installation_id}",
      parameters: { installation_id: id },
      schema: installationSchema.refine((found) => found.id === id),
    });
    return data;
  } catch (error) {
    if (!(error instanceof GatewayError) || error.code !== "not_found") throw error;
  }
  // GitHub also answers `404` if something is wrong with the App or on the way. This request fails then.
  const { githubAppId } = run.config;
  await run.gateway.rest({
    ...(await askAsApp(run)),
    route: "GET /app",
    schema: z.looseObject({ id: z.literal(githubAppId) }),
  });
  return "uninstalled";
}

async function searchInstallation(run: Run): Promise<Installation | undefined> {
  let place: Readonly<Record<string, string>> | null = {};
  for (let page = 0; place !== null; page++) {
    if (page === MOST_PAGES) throw new GatewayError("invalid_response");
    const answer: Changed<Installation[]> = await run.gateway.rest({
      ...(await askAsApp(run)),
      route: "GET /app/installations",
      parameters: { per_page: PAGE_SIZE, ...place },
      schema: z.array(installationSchema),
    });
    const own = answer.data.find((installation) => isOfOwner(run, installation));
    if (own) return own;
    place = answer.nextPage;
  }
  return undefined;
}

type Status = typeof githubConnection.$inferSelect.status;

function statusOf(installation: Installation | undefined): Status {
  if (!installation) return "not_installed";
  // First, because it is the only status without tokens.
  if (!hasOnlyReadPermissions(installation.permissions)) return "excess_permissions";
  return installation.suspended_at ? "suspended" : "connected";
}

/**
 * `false` if everything was deleted meanwhile. The first accepted installation gives one event (R-042), after the
 * commit. If the worker is killed in between, the event is lost, and nothing repeats it.
 */
async function storeConnection(
  run: Run,
  installation: Installation | undefined,
  status: Status,
): Promise<boolean> {
  let isFirst = false;
  const isStored = await write(run, async (tx) => {
    isFirst = await setConnection(tx, installation, status);
  });
  if (isStored && isFirst) {
    const event = { name: "github_connected", fields: {} } as const;
    await recordUsageEvent(run.database, { generation: run.generation, event });
  }
  return isStored;
}

/** `true` for the first installation that was ever accepted. */
async function setConnection(
  tx: Transaction,
  installation: Installation | undefined,
  status: Status,
): Promise<boolean> {
  const [before] = await tx.select().from(githubConnection);
  // The account stays after an uninstallation, so that a new one is not the first.
  const values = {
    installationId: installation?.id ?? null,
    accountId: installation?.account.id ?? before?.accountId ?? null,
    repositorySelection: installation?.repository_selection ?? null,
    permissions: installation?.permissions ?? {},
    status,
  };
  const { onlyRow: target } = githubConnection;
  await tx.insert(githubConnection).values(values).onConflictDoUpdate({ target, set: values });
  return installation !== undefined && !before?.accountId && !before?.installationId;
}

// --- The list ------------------------------------------------------------------------------------

interface Grants {
  readonly listed: readonly RepositoryFacts[];
  /** GitHub's IDs of the stored repositories whose access is gone for certain. */
  readonly revoked: readonly number[];
}

/**
 * A complete list can lack a repository that slipped between two of its pages. So the missing ones are looked
 * for in a second complete list, and one that is in either of them is not revoked. Two complete lists that are
 * both empty by a fault at GitHub cannot be told from access that is gone.
 */
async function readGrants(run: Run): Promise<Grants> {
  const { gateway, database, signal } = run;
  const read = () => readInstallationRepositories(gateway, { purpose: "reconcile", signal });
  const missingFrom = (
    ids: readonly number[],
    { repositories, isComplete }: Awaited<ReturnType<typeof read>>,
  ) => {
    const granted = new Set(repositories.map(({ id }) => id));
    return isComplete ? ids.filter((id) => !granted.has(id)) : [];
  };
  const first = await read();
  const missing = missingFrom(await readStoredIds(database), first);
  if (missing.length === 0) return { listed: first.repositories, revoked: [] };
  const second = await read();
  return { listed: second.repositories, revoked: missingFrom(missing, second) };
}

async function readStoredIds(database: Database): Promise<readonly number[]> {
  const ofApps = await database.select({ id: apps.githubRepoId }).from(apps);
  const ofGrants = await database
    .select({ id: grantedRepositories.githubRepoId })
    .from(grantedRepositories);
  return [...new Set([...ofApps, ...ofGrants].map(({ id }) => id))];
}

/** One statement can have 65,535 parameters, and a row has five. */
const BATCH = 1_000;

/**
 * T-060 makes the apps from these rows. An exclusion always wins, also one that was written while the list was
 * read (ADR-0007).
 */
async function storeGrants(
  tx: Transaction,
  own: readonly RepositoryFacts[],
  revoked: readonly number[],
): Promise<void> {
  const { githubRepoId } = grantedRepositories;
  if (revoked.length > 0) {
    await tx.delete(grantedRepositories).where(inArray(githubRepoId, revoked));
  }
  const excluded = await tx.select().from(excludedRepositories);
  const excludedIds = new Set(excluded.map((row) => row.githubRepoId));
  const rows = own
    .filter(({ id }) => !excludedIds.has(id))
    .map(({ id, owner, name, isPrivate, isFork, isArchived }) => ({
      ...{ githubRepoId: id, fullName: `${owner}/${name}`, isPrivate, isFork, isArchived },
    }));
  const set = {
    fullName: sql`excluded.full_name`,
    isPrivate: sql`excluded.is_private`,
    isFork: sql`excluded.is_fork`,
    isArchived: sql`excluded.is_archived`,
  };
  for (let start = 0; start < rows.length; start += BATCH) {
    await tx
      .insert(grantedRepositories)
      .values(rows.slice(start, start + BATCH))
      .onConflictDoUpdate({ target: githubRepoId, set });
  }
}

// --- Names ---------------------------------------------------------------------------------------

const NAMED = {
  id: apps.id,
  githubRepoId: apps.githubRepoId,
  owner: apps.ownerLogin,
  name: apps.name,
};
type Name = Pick<RepositoryFacts, "owner" | "name">;
/** As the index `apps_full_name` compares them. */
const keyOf = ({ owner, name }: Name) => `${owner}/${name}`.toLowerCase();

/**
 * Gives every app the name of its repository, also a hidden one: nothing else corrects that, and the app that
 * has its old name now could not store its sync. The index is checked row by row, so apps that swap their
 * names first get a name that GitHub does not allow.
 *
 * A sync that runs meanwhile has read the old name, so it stores nothing: the generation of the app is another one.
 * The app stays due, and the next sync reads all of it again.
 */
async function storeNames(tx: Transaction, listed: readonly RepositoryFacts[]): Promise<void> {
  const names = new Map<number, Name>(listed.map((repository) => [repository.id, repository]));
  const newNameOf = ({ githubRepoId, owner, name }: Name & { readonly githubRepoId: number }) => {
    const now = names.get(githubRepoId);
    return now && (now.owner !== owner || now.name !== name) ? now : undefined;
  };
  const inOrder = () => tx.select(NAMED).from(apps).orderBy(asc(apps.id));
  if (!(await inOrder()).some(newNameOf)) return;
  // All of them, because a sync stores names too, and could take one that is given here.
  const rows = await inOrder().for("update");
  // Also of those that cannot have their new name yet. It finds nothing in the runs after this one.
  await dropMovedHtml(
    tx,
    rows.filter(newNameOf).map(({ id }) => id),
  );
  const changes = withoutTaken(
    rows.map((row) => ({ id: row.id, before: row, after: newNameOf(row) ?? row })),
  ).filter(({ before, after }) => before !== after);
  if (changes.length === 0) return;
  const ids = changes.map(({ id }) => id);
  await tx
    .update(apps)
    .set({ name: sql`'/' || ${apps.id}`, syncGeneration: sql`${apps.syncGeneration} + 1` })
    .where(inArray(apps.id, ids));
  for (const { id, after } of changes) {
    await tx.update(apps).set({ ownerLogin: after.owner, name: after.name }).where(eq(apps.id, id));
  }
}

interface Naming {
  readonly id: string;
  readonly before: Name;
  readonly after: Name;
}

/**
 * An app keeps its old name if another one would have the new name too: one outside the list, or a second one
 * of a list that changed while it was read. That old name can be the new one of a third app, so this repeats.
 */
function withoutTaken(namings: readonly Naming[]): readonly Naming[] {
  const counts = new Map<string, number>();
  for (const { after } of namings) counts.set(keyOf(after), (counts.get(keyOf(after)) ?? 0) + 1);
  const isBlocked = ({ before, after }: Naming) =>
    before !== after && counts.get(keyOf(after)) !== 1;
  if (!namings.some(isBlocked)) return namings;
  return withoutTaken(
    namings.map((naming) => (isBlocked(naming) ? { ...naming, after: naming.before } : naming)),
  );
}

// --- Deletions -----------------------------------------------------------------------------------

/**
 * In the order of the app IDs, each in a transaction of its own, so that no other write waits for all of them.
 * What a run does not reach, the next one finds again. `true` if there was one.
 */
async function deleteRevokedApps(run: Run, revoked: readonly number[]): Promise<boolean> {
  if (revoked.length === 0) return false;
  const found = await run.database
    .select({ appId: apps.id })
    .from(apps)
    .where(inArray(apps.githubRepoId, revoked))
    .orderBy(asc(apps.id));
  return deleteEach(run, found);
}

async function deleteEach(run: Run, found: readonly { appId: string }[]): Promise<boolean> {
  for (const app of found) {
    if (!(await write(run, (tx) => run.deleteAppData(tx, app)))) return false;
  }
  return found.length > 0;
}

/** The connection comes last: as long as the ID is stored, an interrupted run is repeated. */
async function deleteEveryApp(run: Run): Promise<boolean> {
  const inOrder = (db: Pick<Database, "select">) =>
    db.select({ appId: apps.id }).from(apps).orderBy(asc(apps.id));
  const hasDeleted = await deleteEach(run, await inOrder(run.database));
  await write(run, async (tx) => {
    // An import can have added one since.
    for (const app of await inOrder(tx)) await run.deleteAppData(tx, app);
    await tx.delete(grantedRepositories);
    await setConnection(tx, undefined, "not_installed");
  });
  return hasDeleted;
}
