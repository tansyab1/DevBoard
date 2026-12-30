import "server-only";
import { and, eq, gt, max, sql } from "drizzle-orm";
import { requireOwner } from "@/features/auth/application/require-owner";
import { webOwnerCheck } from "@/features/auth/infrastructure/owner-check";
import { getConfig, type Config } from "@/platform/config";
import { getWebDatabase, type Database } from "@/platform/db";
import {
  InstanceStateMissingError,
  readInstanceState,
  writeWithLock,
  type LockedTransaction,
} from "@/platform/db/instance-lock";
import {
  githubConnection,
  grantedRepositories,
  instanceState,
  usageEvents,
} from "@/platform/db/schema";
import { READ_PERMISSIONS } from "@/platform/github/tokens";
import type { components } from "@/platform/http/api-types.gen";
import { ProblemError } from "@/platform/http/problem";
import { JOBS, webJobs } from "@/platform/jobs";

type Connection = components["schemas"]["GithubConnection"];
type Row = typeof githubConnection.$inferSelect;

export interface ConnectionAnswer {
  readonly data: Connection;
  /** That of the database. */
  readonly serverTime: Date;
}

/** What the last check has stored, for S1, S5 and S6 (R-003). */
export async function readConnection(db: Pick<Database, "select">): Promise<ConnectionAnswer> {
  const [found] = await db
    .select({
      row: githubConnection,
      grantedCount: sql`(select count(*) from ${grantedRepositories})`.mapWith(Number),
      hasSyncError: hasConnectionError(db),
      serverTime: sql`clock_timestamp()`.mapWith(usageEvents.occurredAt),
    })
    .from(instanceState)
    .leftJoin(githubConnection, sql`true`);
  if (!found) throw new InstanceStateMissingError();
  const { row, grantedCount, hasSyncError, serverTime } = found;
  const data: Connection = {
    status: row?.status ?? "not_installed",
    repositorySelection: row?.repositorySelection ?? null,
    grantedCount,
    permissions: permissionsOf(row),
    ...linksOf(row, hasSyncError, getConfig("web")),
    lastSyncError: hasSyncError ? "connection_error" : null,
  };
  return { data, serverTime };
}

/**
 * Whether a sync got a token with wrong permissions, and none of any app has succeeded since. Only the events
 * have the time of both: `apps` keeps the code without one. The index on the event and its time answers it. An
 * event that could not be stored makes this wrong until the next sync.
 */
function hasConnectionError(db: Pick<Database, "select">) {
  const { event, occurredAt, fields } = usageEvents;
  const lastSuccess = db
    .select({ at: max(occurredAt) })
    .from(usageEvents)
    .where(eq(event, "sync_completed"));
  const failures = db
    .select({ at: occurredAt })
    .from(usageEvents)
    .where(
      and(
        eq(event, "sync_failed"),
        eq(sql`${fields} ->> 'reason'`, "connection_error"),
        gt(occurredAt, sql`coalesce((${lastSuccess}), '-infinity')`),
      ),
    );
  return sql<boolean>`exists (${failures})`;
}

type PermissionName = keyof typeof READ_PERMISSIONS;

/** The contract knows no other name and no other level. `excess_permissions` tells that there is more. */
function permissionsOf(row: Row | null): Connection["permissions"] {
  return Object.entries(READ_PERMISSIONS).flatMap(([name, level]) =>
    row?.permissions[name] === level ? [{ name: name as PermissionName, level }] : [],
  );
}

/**
 * Permissions are changed in the registration of the App, everything else in its installation: a suspension
 * ends only there, also after a sync that got no token. Without an installation there is nothing to manage.
 */
function linksOf(
  row: Row | null,
  hasSyncError: boolean,
  { githubWebUrl, githubAppSlug }: Pick<Config<"web">, "githubWebUrl" | "githubAppSlug">,
): Pick<Connection, "installUrl" | "manageUrl"> {
  const installUrl = `${githubWebUrl}/apps/${githubAppSlug}/installations/new`;
  const status = row?.status;
  if (status === "excess_permissions" || (hasSyncError && status === "connected")) {
    return { installUrl, manageUrl: `${githubWebUrl}/settings/apps/${githubAppSlug}` };
  }
  const id = row?.installationId ?? null;
  return {
    installUrl,
    manageUrl: id === null ? null : `${githubWebUrl}/settings/installations/${id}`,
  };
}

/**
 * Queues a check of the installation. It takes nothing from the request but the session: only the check finds
 * out whose installation there is (ADR-0002). Throws `unauthenticated` if all data was deleted meanwhile.
 */
export async function startCheck(headers: Headers): Promise<ConnectionAnswer> {
  const db = getWebDatabase();
  const { dataGeneration: generation } = await readInstanceState(db);
  // Again: a deletion of all data since the check of the kit has ended the session, and a later one changes
  // the generation.
  await requireOwner(headers.get("cookie"), webOwnerCheck());
  const jobs = await webJobs(db);
  const written = await writeWithLock(db, { lock: "key share", generation }, async (tx) => {
    await showChecking(tx);
    await jobs.send(tx, JOBS.installationReconcile, null);
    return readConnection(tx);
  });
  if (written.outcome === "refused") throw new ProblemError("unauthenticated");
  return written.value;
}

/**
 * Only a connection that is not there becomes `checking`. Every other status stays until the check has a
 * result, because a check that fails keeps it, and `excess_permissions` must go on stopping the tokens (R-003).
 */
async function showChecking(tx: LockedTransaction): Promise<void> {
  const { onlyRow: target, status } = githubConnection;
  await tx
    .insert(githubConnection)
    .values({ status: "checking" })
    .onConflictDoUpdate({
      target,
      set: { status: "checking" },
      setWhere: eq(status, "not_installed"),
    });
}
