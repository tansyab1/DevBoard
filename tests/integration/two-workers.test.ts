import { and, asc, eq, sql } from "drizzle-orm";
import { createServer, request as sendRequest } from "node:http";
import { describe, expect, test, vi } from "vitest";
import { startSyncRun } from "@/features/sync/application";
import { runStore } from "@/features/sync/infrastructure/runs";
import { syncPeriodMs } from "@/features/sync/domain/slots";
import {
  apps,
  githubConnection,
  ownerProfile,
  rateLimitState,
  syncPauses,
  syncRunItems,
  syncRuns,
} from "@/platform/db/schema";
import { JOBS, startJobs } from "@/platform/jobs";
import { createLogger } from "@/platform/logging";
import { INSTALLATION_ID } from "@/tools/fake-github/app";
import { startFakeGithub } from "@/tools/fake-github/server";
import { activeInstance, inLock, jobRows, UNTIL } from "./support/jobs";
import { setupPostgres, type TestDatabase } from "./support/postgres";
import { listen, type CleanUps } from "./support/proxy";
import { insertApp, present } from "./support/schema";
import { startReal, temporaryFile, workerSettings } from "./support/worker";
import { setupBundle } from "./support/worker-bundle";

/*
 * Two real processes on one real PostgreSQL (R-033, ADR-0004). Nothing here waits for a fixed time: a test
 * goes on when a process has said something, or when the database or GitHub has seen it.
 *
 * Who did what comes from outside the processes. Triggers write a journal of what each worker changes, in the
 * order of the database, and each worker has its own way to the fake GitHub, which notes its requests.
 */

const WORKING = "the worker works";
const STANDBY = "the worker stands by, because another one holds the lock";
const TEST_MS = 240_000;
const MINUTE = 60_000;
/** Between two slots of an app, with the interval of a new instance. */
const PERIOD_MS = syncPeriodMs(15);
/** Synced by the schedule, and as the owner asked. */
const [HELD, DONE, ASKED] = [0, 1, 2];
const SYNC_QUEUES = [JOBS.appSyncScheduled.queue, JOBS.appSync.queue];

type OnFinished = (work: () => void | Promise<void>) => void;
type Name = "first" | "second";
type Worker = Awaited<ReturnType<World["startWorker"]>>;
type World = Awaited<ReturnType<typeof setUp>>;

const postgres = setupPostgres();
const bundle = setupBundle();

const inMinutes = (minutes: number) => new Date(Date.now() + minutes * MINUTE);

/** What the workers changed. The oldest first. */
interface Entry extends Record<string, unknown> {
  readonly worker: string;
  readonly what: "heartbeat" | "item" | "job" | "synced";
  readonly app: string | null;
  readonly value: string;
}

/** `PGAPPNAME` gives every connection of a process its name, and the triggers note it. */
const JOURNAL = `
  create schema journal;
  create table journal.entries (
    id bigint generated always as identity, worker text, what text, app text, value text);
  create function journal.note() returns trigger language plpgsql security definer as $$
  declare new_row jsonb := to_jsonb(new);
  begin
    insert into journal.entries (worker, what, app, value) values (
      current_setting('application_name'), tg_argv[0], new_row ->> tg_argv[1], new_row ->> tg_argv[2]);
    return null;
  end $$;
  create trigger note after insert or update on worker_state
    for each row execute function journal.note('heartbeat', '', 'seen_at');
  create trigger note after insert or update on sync_run_items
    for each row execute function journal.note('item', 'app_id', 'status');
  create trigger note after update on apps
    for each row when (new.last_synced_at is distinct from old.last_synced_at)
    execute function journal.note('synced', 'id', 'last_synced_at');
  create trigger note after update on pgboss.job
    for each row when (new.state = 'active' and old.state <> 'active')
    execute function journal.note('job', '', 'name');`;

interface SentRequest {
  readonly path: string;
  /** Its place among all requests and ends of all workers of the test. */
  readonly number: number;
  isOpen: boolean;
}

/** The way of one worker to GitHub. It can keep the requests for some repositories waiting. */
async function wayTo(target: string, cleanUps: CleanUps, count: () => number) {
  const sent: SentRequest[] = [];
  let held: readonly string[] = [];
  let release = Promise.withResolvers<void>();
  const isHeld = (path: string) => held.some((name) => path.startsWith(`/repos/${name}`));

  const server = createServer((incoming, answer) => {
    const path = incoming.url ?? "/";
    const entry: SentRequest = { path, number: count(), isOpen: true };
    sent.push(entry);
    answer.on("close", () => (entry.isOpen = false)).on("error", () => {});
    const { method, headers } = incoming;
    const goOn = () => {
      if (answer.destroyed) return;
      // With the name of this way, so that a link in the answer leads here too.
      const outgoing = sendRequest(new URL(path, target), { method, headers }, (found) => {
        answer.writeHead(found.statusCode ?? 502, found.headers);
        found.pipe(answer);
      });
      outgoing.on("error", () => answer.destroy());
      incoming.pipe(outgoing);
    };
    if (isHeld(path)) void release.promise.then(goOn);
    else goOn();
  });
  const port = await listen(server, cleanUps);
  return {
    url: `http://127.0.0.1:${String(port)}`,
    sent,
    hold: (names: readonly string[]) => {
      release = Promise.withResolvers();
      held = names;
    },
    release: () => {
      held = [];
      release.resolve();
    },
    /** Whether a request for each of the held repositories waits. */
    isHolding: () =>
      held.every((name) =>
        sent.some(({ path, isOpen }) => isOpen && path.startsWith(`/repos/${name}`)),
      ),
  };
}

/** Three visible apps that were synced before and are not due, and a connection to the fake GitHub. */
async function setUp(onFinished: OnFinished) {
  const [database, fake] = await Promise.all([activeInstance(postgres), startFakeGithub()]);
  const cleanUps: CleanUps = [() => fake.close()];
  onFinished(async () => {
    for (const cleanUp of cleanUps.toReversed()) await cleanUp();
  });
  const { app, owner } = database;
  await owner
    .insert(githubConnection)
    .values({ installationId: INSTALLATION_ID, status: "connected" });
  await owner.insert(ownerProfile).values({ githubUserId: 1_000_001, login: "test--owner" });
  const bucket = {
    ...{ limit: 5_000, used: 0, scheduledTokens: 60 },
    ...{ resetAt: inMinutes(60), refilledAt: new Date() },
  };
  await owner.insert(rateLimitState).values([
    { resource: "rest", ...bucket },
    { resource: "graphql", ...bucket },
  ]);
  const { accounts, repositories } = fake.control.state();
  const found = repositories.slice(0, 3).map(({ id, ownerId, name }) => {
    const { login } = present(accounts.find((account) => account.id === ownerId));
    return { githubRepoId: id, ownerLogin: login, name };
  });
  const ids: string[] = [];
  for (const values of found) {
    ids.push(
      await insertApp(database, {
        ...values,
        lastSyncedAt: inMinutes(-5),
        // The slot was a minute ago, so without `makeDue` no app is due for the time of the test.
        nextSyncAt: new Date(inMinutes(-1).getTime() + PERIOD_MS),
        syncSlot: (inMinutes(-1).getTime() % PERIOD_MS) / PERIOD_MS,
      }),
    );
  }
  await owner.$client.query(JOURNAL);

  const { jobs, stop } = await sender(database);
  onFinished(stop);
  let counted = 0;
  const count = () => ++counted;
  const keyFile = temporaryFile(fake.credentials.privateKey, onFinished);

  const world = {
    database,
    ids,
    names: found.map(({ ownerLogin, name }) => `${ownerLogin}/${name}`),
    count,

    startWorker: async (name: Name) => {
      const way = await wayTo(fake.urls.api, cleanUps, count);
      const settings = {
        ...workerSettings(database.appUrl, keyFile),
        PGAPPNAME: name,
        GITHUB_APP_ID: fake.credentials.appId,
        GITHUB_API_URL: way.url,
        GITHUB_WEB_URL: fake.urls.web,
      };
      return { name, way, ...startReal({ bundle: bundle(), settings, onFinished }) };
    },
    journal: async (): Promise<Entry[]> => {
      const { rows } = await owner.execute<Entry>(
        sql`select worker, what, app, value from journal.entries
          where worker in ('first', 'second') order by id`,
      );
      return rows;
    },
    /** The apps that a worker has synced, by their place in `ids`. */
    synced: async (worker?: Name): Promise<number[]> =>
      (await world.journal())
        .filter((entry) => entry.what === "synced" && (!worker || entry.worker === worker))
        .map((entry) => ids.indexOf(entry.app ?? ""))
        .toSorted(),
    makeDue: async (...places: number[]) => {
      for (const place of places) {
        await app
          .update(apps)
          .set({ nextSyncAt: inMinutes(-1) })
          .where(eq(apps.id, present(ids[place])));
      }
    },
    /** As "Refresh" of one app does it. The next tick queues its sync. */
    askFor: (place: number) =>
      inLock(app, (tx) => startSyncRun(tx, { kind: "refresh_app", appIds: [present(ids[place])] })),
    /** A second job for the same due time. */
    queueAgain: (place: number) =>
      inLock(app, (tx) => jobs.send(tx, JOBS.appSyncScheduled, { appId: present(ids[place]) })),
    /** An open item of a sync that a worker did not end. The app is not due, so no tick queues it again. */
    leaveRun: (place: number) =>
      inLock(app, (tx) =>
        runStore.insertRun(tx, { trigger: "webhook", scope: "app", status: "running" }, [
          present(ids[place]),
        ]),
      ),
    /** One more tick, from its start to its end. */
    tick: async () => {
      // The answer "running" is about one that may have read the apps before this call.
      await vi.waitUntil(async () => {
        const sent = await inLock(app, (tx) => jobs.send(tx, JOBS.scheduleTick, null));
        return sent.outcome === "written" && sent.value !== "running";
      }, UNTIL);
      await vi.waitUntil(async () => {
        const ticks = await jobRows(app, JOBS.scheduleTick.queue);
        return ticks.every(({ state }) => state === "completed");
      }, UNTIL);
    },
    syncJobs: async () => {
      const rows = await Promise.all(SYNC_QUEUES.map((queue) => jobRows(app, queue)));
      return rows.flat();
    },
    /** The states of the jobs of an app that are not over. */
    jobsOf: async (place: number) =>
      (await world.syncJobs())
        .filter(({ data }) => (data as { appId: string }).appId === ids[place])
        .map(({ state }) => state)
        .filter((state) => !["completed", "failed"].includes(state))
        .toSorted(),
    openItems: async () =>
      app
        .select({ status: syncRunItems.status, run: syncRuns.status })
        .from(syncRunItems)
        .innerJoin(syncRuns, eq(syncRuns.id, syncRunItems.runId))
        .where(
          and(
            sql`${syncRuns.status} in ('queued', 'running')`,
            sql`${syncRunItems.status} not in ('succeeded', 'failed')`,
          ),
        ),
    /** Ends when no sync waits or runs. */
    isQuiet: () =>
      vi.waitUntil(async () => {
        const open = (await world.syncJobs()).filter(
          ({ state }) => !["completed", "failed"].includes(state),
        );
        return open.length === 0 && (await world.openItems()).length === 0;
      }, UNTIL),
  };
  return world;
}

/** Queues jobs as `web` does. */
async function sender({ app }: TestDatabase) {
  const jobs = await startJobs({
    pool: app.$client,
    process: "web",
    log: createLogger(() => {}),
  });
  await jobs.prepareQueues();
  return { jobs, stop: () => jobs.stop({ timeoutMs: 1_000 }) };
}

const heartbeats = (entries: readonly Entry[], worker: Name) =>
  entries.filter((entry) => entry.worker === worker && entry.what === "heartbeat");

/** The apps whose sync a worker began again before it had ended it. */
function syncedTwiceAtOnce(entries: readonly Entry[]): string[] {
  const running = new Set<string>();
  const twice: string[] = [];
  for (const { worker, what, app, value } of entries) {
    if (what !== "item") continue;
    const sync = `${worker} ${app}`;
    if (value !== "running") running.delete(sync);
    else if (running.has(sync)) twice.push(sync);
    else running.add(sync);
  }
  return twice;
}

/** Has a limit, so that a worker without the lock that works fails soon, and with what it said. */
const standsBy = (worker: Worker) =>
  vi.waitFor(() => expect(worker.output()).toContain(STANDBY), UNTIL);

/** The connections of a process. The one of the lock is the only one that a standby needs. */
async function connectionsOf({ owner }: TestDatabase, worker: Name): Promise<number> {
  const { rows } = await owner.execute<{ count: number }>(sql`
    select count(*)::int as count from pg_stat_activity
    where datname = current_database() and application_name = ${worker}`);
  return present(rows[0]).count;
}

/** The names of the workers with the lock. */
async function holders({ owner }: TestDatabase): Promise<string[]> {
  const { rows } = await owner.execute<{ name: string }>(sql`
    select application_name as name from pg_locks join pg_stat_activity using (pid)
    where locktype = 'advisory' and granted and application_name in ('first', 'second')
      and database = (select oid from pg_database where datname = current_database())`);
  return rows.map(({ name }) => name);
}

/** Ends the lock connection, as an administrator or a restart of the server does. The others stay. */
async function endLockConnection({ app }: TestDatabase): Promise<void> {
  const { rows } = await app.execute(sql`
    select pg_terminate_backend(pid) from pg_locks
    where locktype = 'advisory' and granted
      and database = (select oid from pg_database where datname = current_database())`);
  expect(rows).toHaveLength(1);
}

const stopsOf = async ({ app }: TestDatabase) =>
  (await app.select().from(syncPauses).orderBy(asc(syncPauses.startedAt))).map(
    ({ kind, startedAt, endedAt }) => ({ kind, startedAt, endedAt }),
  );

describe.concurrent("two real workers", { timeout: TEST_MS }, () => {
  test("only the holder works and writes the heartbeat", async ({ onTestFinished: onFinished }) => {
    const world = await setUp(onFinished);
    const { database } = world;
    // The work waits before they start.
    await world.makeDue(HELD, DONE);
    await world.askFor(ASKED);
    const both = await Promise.all([world.startWorker("first"), world.startWorker("second")]);
    const holder = await Promise.any(both.map((worker) => worker.said(WORKING).then(() => worker)));
    const standby = present(both.find((worker) => worker !== holder));
    await standsBy(standby);

    await vi.waitUntil(async () => (await world.synced()).length >= 3, UNTIL);
    await world.isQuiet();
    // The second heartbeat comes 10 seconds after the first one, and the standby would have written one too.
    await vi.waitUntil(
      async () => heartbeats(await world.journal(), holder.name).length >= 2,
      UNTIL,
    );
    await world.tick();
    await world.queueAgain(HELD);
    await world.isQuiet();

    const entries = await world.journal();
    expect(new Set(entries.map(({ worker }) => worker))).toEqual(new Set([holder.name]));
    expect(new Set(entries.map(({ what }) => what))).toEqual(
      new Set(["heartbeat", "job", "item", "synced"]),
    );
    expect(await world.synced()).toEqual([HELD, DONE, ASKED]);
    expect(holder.way.sent.length).toBeGreaterThan(0);
    expect(standby.way.sent).toEqual([]);
    expect(await connectionsOf(database, standby.name)).toBe(1);
    expect(await holders(database)).toEqual([holder.name]);
    expect(await holder.askHealth()).toEqual({ status: 200, body: { status: "ok" } });
    expect(await standby.askHealth()).toEqual({ status: 200, body: { status: "standby" } });
    // The first worker of an instance follows no other.
    expect(await stopsOf(database)).toEqual([]);
  });

  /** "Taking over" of R-033. Two syncs run when it happens. */
  test.for([
    {
      event: "SIGKILL",
      end: ({ first }: { first: Worker }) => void first.child.kill("SIGKILL"),
      code: null,
      left: 2,
    },
    {
      event: "a lost lock connection",
      end: ({ world }: { world: World }) => endLockConnection(world.database),
      code: 1,
      left: 2,
    },
    {
      event: "a rolling restart",
      end: async ({ first }: { first: Worker }) => {
        first.child.kill("SIGTERM");
        await first.said("the worker stops");
        first.way.release();
      },
      code: 0,
      left: 0,
    },
  ])(
    "$event leaves one worker, records one worker_stop, and no app is synced twice at once",
    async ({ end, code, left }, { onTestFinished: onFinished }) => {
      const world = await setUp(onFinished);
      const { database, names } = world;
      const first = await world.startWorker("first");
      await first.said(WORKING);
      const second = await world.startWorker("second");
      await standsBy(second);

      await world.makeDue(DONE);
      await world.tick();
      await vi.waitUntil(async () => (await world.synced()).length > 0, UNTIL);
      await world.isQuiet();
      // GitHub waits only from here on, because the worker gives up a request after 15 seconds.
      first.way.hold([present(names[HELD]), present(names[ASKED])]);
      await world.askFor(ASKED);
      await world.makeDue(HELD);
      await world.tick();
      await vi.waitUntil(() => first.way.isHolding(), UNTIL);
      // A worker sends itself a tick at its start and each minute, so a second one can always come. The app
      // is still due then and gets a second job. This tick makes that so in every run.
      await world.tick();
      expect(await world.jobsOf(HELD)).toEqual(["active", "created"]);
      expect(await world.jobsOf(ASKED)).toEqual(["active"]);
      expect(await world.synced()).toEqual([DONE]);
      await world.leaveRun(DONE);
      await end({ first, world });
      expect(await first.exited).toBe(code);
      const ended = world.count();
      const sentByFirst = first.way.sent.length;

      await second.said(WORKING);
      await vi.waitUntil(async () => (await world.synced()).length >= 3, UNTIL);
      // The tick finds nothing that is still due.
      await world.tick();
      await world.isQuiet();
      expect(await world.synced()).toEqual([HELD, DONE, ASKED]);
      expect(await world.synced("second")).toEqual(left > 0 ? [HELD, ASKED] : []);
      const closed = (await world.syncJobs()).filter(({ state }) => state === "failed");
      expect(closed.map(({ output }) => JSON.stringify(output))).toEqual(
        Array.from({ length: left }, () => expect.stringContaining("worker_stopped") as string),
      );

      // It goes on with the next due time.
      await world.makeDue(HELD, DONE, ASKED);
      await world.tick();
      await vi.waitUntil(async () => (await world.synced()).length >= 6, UNTIL);
      await world.isQuiet();
      expect(await world.synced()).toEqual([HELD, HELD, DONE, DONE, ASKED, ASKED]);

      const entries = await world.journal();
      expect(syncedTwiceAtOnce(entries)).toEqual([]);
      const workers = entries.map(({ worker }) => worker);
      expect(workers.lastIndexOf("first")).toBeLessThan(workers.indexOf("second"));
      expect(first.way.sent).toHaveLength(sentByFirst);
      expect(first.way.sent.filter(({ isOpen }) => isOpen)).toEqual([]);
      expect(present(second.way.sent[0]).number).toBeGreaterThan(ended);

      const last = present(heartbeats(entries, "first").at(-1)).value;
      const next = present(heartbeats(entries, "second")[0]).value;
      expect(await stopsOf(database)).toEqual([
        { kind: "worker_stop", startedAt: new Date(last), endedAt: new Date(next) },
      ]);
      expect(await holders(database)).toEqual(["second"]);
      expect(await second.askHealth()).toEqual({ status: 200, body: { status: "ok" } });
    },
  );
});
