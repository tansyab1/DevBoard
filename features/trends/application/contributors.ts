import "server-only";
import { and, eq, isNull, ne, sql } from "drizzle-orm";
import type { Database } from "@/platform/db";
import type { LockedTransaction } from "@/platform/db/instance-lock";
import {
  appContributors,
  apps,
  githubConnection,
  githubUsers,
  instanceState,
  metricSnapshots,
  ownerProfile,
} from "@/platform/db/schema";
import type { GithubGateway } from "@/platform/github/gateway";
import { requireRepository } from "@/platform/github/graphql/repository";
import { readContributors, type Person } from "@/platform/github/reads";
import { TokenError } from "@/platform/github/tokens";
import type { JobContext } from "@/platform/jobs";
import { UNCOUNTED_CONTRIBUTORS } from "../domain/contributor-count";

const TOP = 10;

export interface EnrichContext extends Pick<JobContext, "signal" | "write"> {
  readonly database: Database;
  readonly gateway: GithubGateway;
}
export type EnrichTarget = NonNullable<Awaited<ReturnType<typeof readEnrichTarget>>>;

/** `null` if there is nothing to read: the app is gone or hidden, or the instance has no owner. */
export async function readEnrichTarget(database: Database, appId: string) {
  const [found] = await database
    .select({
      repositoryId: apps.githubRepoId,
      repository: { appId: apps.id, owner: apps.ownerLogin, name: apps.name },
      owner: { id: ownerProfile.githubUserId, login: ownerProfile.login },
      now: sql`clock_timestamp()`.mapWith(apps.lastSyncedAt),
      syncGeneration: apps.syncGeneration,
      dataGeneration: instanceState.dataGeneration,
    })
    .from(apps)
    .innerJoin(instanceState, ne(instanceState.status, "unconfigured"))
    .crossJoin(ownerProfile)
    .where(and(eq(apps.id, appId), eq(apps.visibility, "visible")));
  return found ?? null;
}

/** Who pays, and for which repository. */
export const requestOf = (
  { repository, repositoryId }: EnrichTarget,
  { signal }: Pick<EnrichContext, "signal">,
) => ({ repository, repositoryId, purpose: "enrich", mayRetry: true, signal }) as const;

/**
 * Writes only if the app is as it was before the read: not hidden, purged or deleted meanwhile, with the lock
 * of a sync, so that both come one after the other (plan.md §4.2). A write that comes too late is no error.
 */
export async function storeOfApp(
  { database, write }: Pick<EnrichContext, "database" | "write">,
  { repository: { appId }, syncGeneration, dataGeneration }: EnrichTarget,
  store: (transaction: LockedTransaction) => Promise<void>,
): Promise<void> {
  const lock = { lock: "key share", generation: dataGeneration } as const;
  await write(database, lock, async (transaction) => {
    const [app] = await transaction
      .select({ id: apps.id })
      .from(apps)
      .where(
        and(
          eq(apps.id, appId),
          eq(apps.visibility, "visible"),
          eq(apps.syncGeneration, syncGeneration),
        ),
      )
      .for("no key update");
    if (!app) return;
    // As in a sync, whose connection got too many permissions while it was reading (R-003).
    const isExcess = eq(githubConnection.status, "excess_permissions");
    if ((await transaction.$count(githubConnection, isExcess)) > 0) {
      throw new TokenError("excess_permissions");
    }
    await store(transaction);
  });
}

/**
 * In the order of their ID, so that two jobs do not deadlock. People who are stored as they are only get the
 * lock that stops the clean-up from deleting them, so nobody waits for the author of another app.
 */
export async function storePeople(
  transaction: LockedTransaction,
  people: readonly Person[],
): Promise<void> {
  const wanted = new Map(people.map((person) => [person.id, person]));
  const known = await transaction
    .select()
    .from(githubUsers)
    .where(sql`${githubUsers.githubUserId} = any(${sql.param([...wanted.keys()])}::bigint[])`)
    .orderBy(githubUsers.githubUserId)
    .for("key share");
  const stored = new Map(known.map((row) => [row.githubUserId, row]));
  const changed = [...wanted.values()]
    .filter(({ id, login, avatarUrl, isBot }) => {
      const row = stored.get(id);
      return row?.login !== login || row.avatarUrl !== avatarUrl || row.isBot !== isBot;
    })
    .sort((one, other) => one.id - other.id);
  if (changed.length === 0) return;
  await transaction
    .insert(githubUsers)
    .values(
      changed.map(({ id, login, avatarUrl, isBot }) => ({
        githubUserId: id,
        login,
        avatarUrl,
        isBot,
      })),
    )
    .onConflictDoUpdate({
      target: githubUsers.githubUserId,
      set: {
        login: sql`excluded.login`,
        avatarUrl: sql`excluded.avatar_url`,
        isBot: sql`excluded.is_bot`,
      },
    });
}

/** The number of contributors and the first 10 (R-024). Those without a GitHub account are not counted. */
export async function refreshContributors(
  context: EnrichContext,
  target: EnrichTarget,
): Promise<void> {
  const { appId } = target.repository;
  const request = requestOf(target, context);
  const { contributors, isComplete } = await readContributors(context.gateway, request);
  // The list does not say whose it is, and another repository can have got the name meanwhile.
  await requireRepository(context.gateway, request);
  const count = isComplete ? contributors.length : UNCOUNTED_CONTRIBUTORS;
  const top = contributors.slice(0, TOP);

  await storeOfApp(context, target, async (transaction) => {
    await transaction.update(apps).set({ contributors: count }).where(eq(apps.id, appId));
    await storePeople(transaction, top);
    await transaction.delete(appContributors).where(eq(appContributors.appId, appId));
    if (top.length > 0) {
      await transaction.insert(appContributors).values(
        top.map(({ id, contributions }, index) => ({
          appId,
          githubUserId: id,
          commits: contributions,
          rank: index + 1,
        })),
      );
    }
    // An import writes its first snapshot before anybody has read this number. A number that is there stays,
    // because a day has one value (R-026), and so does the gap of an earlier day.
    await transaction
      .update(metricSnapshots)
      .set({ contributors: count })
      .where(
        and(
          eq(metricSnapshots.appId, appId),
          eq(metricSnapshots.day, sql`(now() at time zone 'utc')::date`),
          isNull(metricSnapshots.contributors),
        ),
      );
  });
}
