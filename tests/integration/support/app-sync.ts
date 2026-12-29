import { asc, desc, eq, sql } from "drizzle-orm";
import { expect, onTestFinished, vi } from "vitest";
import { writeWithLock } from "@/platform/db/instance-lock";
import {
  activityItems,
  apps,
  httpValidators,
  instanceState,
  ownerProfile,
  rateLimitState,
  syncRunItems,
  syncRuns,
  usageEvents,
} from "@/platform/db/schema";
import type { GithubGateway, GraphqlRequest, RestRequest } from "@/platform/github/gateway";
import { JOBS, type JobHandler, type JobPriority } from "@/platform/jobs";
import { createLogger } from "@/platform/logging";
import type * as FakeServer from "@/tools/fake-github/server";
import type { WorkerContext } from "@/worker/context";
import { appSync } from "@/worker/handlers/app-sync";
import { startWorld } from "./github";
import { jobRows, LOCK, queue, start } from "./jobs";
import type { TestPostgres } from "./postgres";
import { present } from "./schema";

// With the address of the fake GitHub itself, every link that it gives is refused.
vi.mock("@/tools/fake-github/server", async (importOriginal) => {
  const original = await importOriginal<typeof FakeServer>();
  return {
    ...original,
    startFakeGithub: () => original.startFakeGithub({ webUrl: "https://github.com" }),
  };
});

export const SCHEDULED = "app-sync-scheduled";
export const SHARED = "app-sync";
export type SyncQueue = typeof SCHEDULED | typeof SHARED;
/** GitHub's IDs of the accounts in the fake. */
export const OWNER = { githubUserId: 1001, login: "demo-owner" };
export const MINUTE = 60_000;
export const HOUR = 60 * MINUTE;
export const DAY = 24 * HOUR;
export const ago = (ms: number) => new Date(Date.now() - ms);

interface RunOptions {
  readonly index?: number;
  readonly signal?: AbortSignal;
  /** Of the job in `app-sync`. */
  readonly priority?: JobPriority;
  /** In place of the real one. */
  readonly gateway?: GithubGateway;
}
export type SyncWorld = Awaited<ReturnType<typeof startSyncWorld>>;

/** The handlers of both sync queues, with a real database, real jobs and the fake GitHub. */
export async function startSyncWorld(postgres: TestPostgres, appCount = 1) {
  const world = await startWorld(postgres, appCount);
  onTestFinished(() => world.close());
  const { database, control } = world;
  const { app, owner } = database;
  const { jobs } = await start(database);
  await owner.insert(ownerProfile).values(OWNER);
  // Never synced, and due.
  await owner.update(apps).set({ lastSyncedAt: null, nextSyncAt: ago(MINUTE) });

  // GraphQL has a bucket of its own, which is empty when DevBoard is new, like that of REST.
  const [rest] = await app.select().from(rateLimitState);
  await owner.insert(rateLimitState).values({ ...present(rest), resource: "graphql" });

  const lines: string[] = [];
  const context = {
    database: app,
    gateway: world.connection.gateway,
    tokens: world.connection.tokens,
    jobs,
    clock: { now: () => performance.now(), wait: () => Promise.resolve() },
    log: createLogger((line) => lines.push(line)),
  } as unknown as WorkerContext;
  const handlers = appSync(context);
  const handlerOf = (name: SyncQueue, gateway?: GithubGateway): JobHandler => {
    const found = gateway ? appSync({ ...context, gateway }) : handlers;
    return present(found.find(({ job }) => job.queue === name));
  };

  const appIdOf = (index = 0) => present(world.apps[index]).id;
  const repositoryOf = (index = 0) => present(world.apps[index]).githubRepoId;

  /** The ID of a job that runs now. */
  async function startJob(name: SyncQueue, { index, priority }: RunOptions): Promise<string> {
    const appId = appIdOf(index);
    if (name === SHARED) await queue(jobs, app, appId, priority);
    else await writeWithLock(app, LOCK, (tx) => jobs.send(tx, JOBS.appSyncScheduled, { appId }));
    const { rows } = await owner.execute<{ id: string }>(sql`
      update pgboss.job set state = 'active'
      where name = ${name} and state = 'created' and data->>'appId' = ${appId} returning id`);
    return present(rows[0]).id;
  }
  const endJob = (id: string) =>
    owner.execute(sql`update pgboss.job set state = 'completed' where id = ${id}`);

  /** One job, as the queue runs it. */
  async function run(name: SyncQueue = SCHEDULED, options: RunOptions = {}): Promise<void> {
    const { signal = new AbortController().signal, index, gateway } = options;
    const jobId = await startJob(name, options);
    try {
      await handlerOf(name, gateway).run(
        { appId: appIdOf(index) },
        {
          jobId,
          signal,
          write: (db, lock, write) => {
            signal.throwIfAborted();
            return writeWithLock(db, lock, write);
          },
        },
      );
    } finally {
      await endJob(jobId);
    }
  }

  /**
   * The real gateway, with a look at each request before it leaves, and at each answer. The name is the route
   * or the name of the query. `answered` may give another answer.
   */
  function watched({
    asked = () => {},
    answered = (_name, answer) => answer,
  }: {
    readonly asked?: (name: string, request: RestRequest | GraphqlRequest) => unknown;
    readonly answered?: (name: string, answer: unknown) => unknown;
  }): GithubGateway {
    const { gateway } = world.connection;
    const through = async (
      name: string,
      request: RestRequest | GraphqlRequest,
      send: () => Promise<unknown>,
    ) => {
      await asked(name, request);
      return answered(name, await send());
    };
    return {
      rest: (request: RestRequest) => through(request.route, request, () => gateway.rest(request)),
      graphql: (request: GraphqlRequest) =>
        through(request.operation, request, () => gateway.graphql(request)),
    } as GithubGateway;
  }
  /** The real gateway. `act` runs once, after the first answer to a request of this name. */
  function interruptedAt(name: string, act: () => unknown): GithubGateway {
    let isDone = false;
    return watched({
      answered: async (found, answer) => {
        if (found === name && !isDone) {
          isDone = true;
          await act();
        }
        return answer;
      },
    });
  }

  return {
    ...world,
    context,
    watched,
    interruptedAt,
    app,
    owner,
    jobs,
    handlers,
    logged: lines,
    appIdOf,
    repositoryOf,
    startJob,
    run,
    row: async (index = 0) =>
      present(
        (
          await owner
            .select()
            .from(apps)
            .where(eq(apps.id, appIdOf(index)))
        )[0],
      ),
    setApp: (values: Partial<typeof apps.$inferInsert>, index = 0) =>
      owner
        .update(apps)
        .set(values)
        .where(eq(apps.id, appIdOf(index))),
    /** The next sync is due, and does not start with a full pass. */
    makeDue: (values: Partial<typeof apps.$inferInsert> = {}, index = 0) =>
      owner
        .update(apps)
        .set({ nextSyncAt: ago(MINUTE), lastFullSyncAt: ago(HOUR), ...values })
        .where(eq(apps.id, appIdOf(index))),
    content: (parts: Omit<Parameters<typeof control.putContent>[0], "repository">, index = 0) =>
      control.putContent({ repository: repositoryOf(index), ...parts }),
    items: () => owner.select().from(activityItems).orderBy(asc(activityItems.number)),
    validators: async () =>
      Object.fromEntries(
        (await owner.select().from(httpValidators)).map(({ resource, etag, lastModified }) => [
          resource,
          { etag, lastModified },
        ]),
      ),
    queued: async (name: string) => jobRows(owner, name),
    events: async () =>
      (await owner.select().from(usageEvents).orderBy(asc(usageEvents.occurredAt))).map(
        ({ event, appId, fields }) => ({ event, appId, fields }),
      ),
    runItems: () =>
      owner
        .select({
          trigger: syncRuns.trigger,
          run: syncRuns.status,
          status: syncRunItems.status,
          errorCode: syncRunItems.errorCode,
          deferredReason: syncRunItems.deferredReason,
          expectedAt: syncRunItems.expectedAt,
        })
        .from(syncRunItems)
        .innerJoin(syncRuns, eq(syncRuns.id, syncRunItems.runId))
        .orderBy(desc(syncRuns.trigger)),
    setInstance: (values: Partial<typeof instanceState.$inferInsert>) =>
      owner.update(instanceState).set(values),
    /** What was sent about the repositories since the last call, by kind or by the name of the query. */
    requests: () => {
      const sent = control
        .requests({})
        .filter(({ service, kind }) => service === "api" && kind !== "token")
        .map(({ kind, query }) => (kind === "graphql" ? present(Object.values(query)[0]) : kind));
      control.clearRequests();
      return sent;
    },
  };
}

/** Fails if a text from GitHub is in the log, in an event or in a job. */
export async function expectNoTrace(world: SyncWorld, text: string): Promise<void> {
  const { rows } = await world.owner.execute<{ found: string }>(sql`
    select string_agg(t::text, ' ') as found from pgboss.job as t`);
  const kept = [...world.logged, JSON.stringify(world.lines), JSON.stringify(await world.events())];
  expect([...kept, rows[0]?.found ?? ""].join("\n")).not.toContain(text);
}
