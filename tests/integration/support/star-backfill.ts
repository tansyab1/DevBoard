import { asc, eq } from "drizzle-orm";
import { metricSnapshots, starBackfills, starHistoryDays } from "@/platform/db/schema";
import { writeWithLock } from "@/platform/db/instance-lock";
import type { GithubGateway } from "@/platform/github/gateway";
import type { WorkerContext } from "@/worker/context";
import { starBackfill } from "@/worker/handlers/star-backfill";
import { ago, DAY, startSyncWorld, type SyncWorld } from "./app-sync";
import type { TestPostgres } from "./postgres";
import { present } from "./schema";

/* The job `star-backfill` with a real database, the real gateway and the fake GitHub. */

export const HISTORY = "GET /repos/{owner}/{repo}/stargazers/history";
export const COUNT = "GET /repos/{owner}/{repo}/stargazers/count";
export const WEEK = 7 * DAY;

export const daysAgo = (days: number): string =>
  ago(days * DAY)
    .toISOString()
    .slice(0, 10);
/** Stars by day, from pairs of an age in days and a number. */
export const daysOfAges = (ages: Readonly<Record<number, number>>): Record<string, number> =>
  Object.fromEntries(Object.entries(ages).map(([age, stars]) => [daysAgo(Number(age)), stars]));
export const sumOf = (days: Readonly<Record<string, number>>): number =>
  Object.values(days).reduce((sum, stars) => sum + stars, 0);

interface BackfillOptions {
  readonly gateway?: GithubGateway;
  readonly signal?: AbortSignal;
  readonly index?: number;
  readonly clock?: WorkerContext["clock"];
}
export type StarWorld = Awaited<ReturnType<typeof startStarWorld>>;

export async function startStarWorld(postgres: TestPostgres, appCount = 1) {
  const world: SyncWorld = await startSyncWorld(postgres, appCount);
  const pauses: number[] = [];
  /** A wait of the job lets the time pass here, for the budget and at GitHub. */
  const clock: WorkerContext["clock"] = {
    now: () => performance.now(),
    wait: (ms) => {
      pauses.push(ms);
      world.pass(ms);
      return Promise.resolve();
    },
  };
  const context: WorkerContext = { ...world.context, clock };

  /** One job, as the queue runs it. */
  const backfill = ({
    gateway = context.gateway,
    signal = new AbortController().signal,
    index,
    clock: another = clock,
  }: BackfillOptions = {}) =>
    starBackfill({ ...context, gateway, clock: another }).run(
      { appId: world.appIdOf(index) },
      {
        jobId: "",
        signal,
        write: async (db, lock, write) => {
          signal.throwIfAborted();
          return writeWithLock(db, lock, async (transaction, state) => {
            const value = await write(transaction, state);
            signal.throwIfAborted();
            return value;
          });
        },
      },
    );

  return {
    ...world,
    context,
    /** How long the job has waited, each time. */
    pausedFor: pauses,
    backfill,
    setStars: (days: Readonly<Record<string, number>>, count?: number, index = 0) =>
      world.control.setStars({
        repository: world.repositoryOf(index),
        days,
        ...(count !== undefined && { count }),
      }),
    /** The first sync: the first snapshot, the row of the backfill and its job. */
    async imported(days: Readonly<Record<string, number>>, count?: number): Promise<void> {
      world.control.setStars({
        repository: world.repositoryOf(),
        days,
        ...(count !== undefined && { count }),
      });
      await world.run();
      world.requests();
    },
    /** The app is as old as this many days: its first snapshot is from then. */
    firstSnapshotIs: (days: number) =>
      world.owner
        .update(metricSnapshots)
        .set({ day: daysAgo(days) })
        .where(eq(metricSnapshots.appId, world.appIdOf())),
    progress: async (index = 0) =>
      present(
        (
          await world.owner
            .select()
            .from(starBackfills)
            .where(eq(starBackfills.appId, world.appIdOf(index)))
        )[0],
      ),
    /** What is stored, by day. */
    history: async (index = 0): Promise<Record<string, number>> =>
      Object.fromEntries(
        (
          await world.owner
            .select()
            .from(starHistoryDays)
            .where(eq(starHistoryDays.appId, world.appIdOf(index)))
            .orderBy(asc(starHistoryDays.day))
        ).map(({ day, newStars }) => [day, newStars]),
      ),
    /** The pages of the history that GitHub was asked for since the last look. */
    pages: (): number[] => {
      const asked = world.control.requests({ kind: "star_history" });
      world.control.clearRequests();
      return asked.map(({ query }) => Number(query.page ?? 1));
    },
    queuedBackfills: async () => (await world.queued("star-backfill")).map(({ data }) => data),
  };
}
