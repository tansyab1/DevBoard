import { asc, eq, sql } from "drizzle-orm";
import { beforeEach, describe, expect, test, vi } from "vitest";
import * as previewRoute from "@/app/api/v1/import-preview/route";
import * as importRoute from "@/app/api/v1/imports/route";
import type * as RequireOwnerModule from "@/features/auth/application/require-owner";
import { sessionCookie } from "@/features/auth/domain/session";
import { createSession } from "@/features/auth/infrastructure/sessions";
import { importLaterGrants } from "@/features/onboarding/application/import";
import { purgeApp } from "@/features/portfolio/application/purge";
import { slotOfApp } from "@/features/sync/domain/slots";
import type * as DatabaseModule from "@/platform/db";
import type { Database } from "@/platform/db";
import { deleteWithLock, signInWithLock, writeWithLock } from "@/platform/db/instance-lock";
import {
  apps,
  excludedRepositories,
  githubConnection,
  grantedRepositories,
  instanceState,
  metricSnapshots,
  starBackfills,
  syncRunItems,
  syncRuns,
} from "@/platform/db/schema";
import { GatewayError } from "@/platform/github/gateway";
import type { components } from "@/platform/http/api-types.gen";
import { JOBS, webJobs } from "@/platform/jobs";
import { expectContractResponse } from "@/tests/helpers/contract";
import {
  backendOf,
  deleteEverything,
  deletionFirst,
  track,
  waitBehind,
  writerFirst,
} from "@/tests/support/deletion-race";
import type { WorkerContext } from "@/worker/context";
import { tick } from "@/worker/handlers/tick";
import { SCHEDULED, SHARED, startSyncWorld, type SyncWorld } from "./support/app-sync";
import { UNTIL } from "./support/jobs";
import { setupPostgres } from "./support/postgres";
import { handlerWith, reconcile, setWorld, WRITE } from "./support/reconcile";
import { insertApp, present } from "./support/schema";
import { APP_URL, asOwner, captureLog, newClient, stubWebSettings } from "./support/web";

const { getWebDatabase } = vi.hoisted(() => ({ getWebDatabase: vi.fn<() => Database>() }));
vi.mock("@/platform/db", async (importOriginal) => ({
  ...(await importOriginal<typeof DatabaseModule>()),
  getWebDatabase,
}));
const { afterCheck } = vi.hoisted(() => ({ afterCheck: vi.fn(async () => {}) }));
// Lets something happen between a check of the session and the write.
vi.mock("@/features/auth/application/require-owner", async (importOriginal) => {
  const original = await importOriginal<typeof RequireOwnerModule>();
  return {
    ...original,
    requireOwner: (...given: Parameters<typeof original.requireOwner>) =>
      original.requireOwner(...given).then(afterCheck),
  };
});

type SyncRun = components["schemas"]["SyncRun"];
type Preview = components["schemas"]["ImportPreview"];

const OWNER = asOwner({
  ...{ githubUserId: 1001, login: "demo-owner", displayName: null, avatarUrl: null },
});
const DEFAULTS = { includeForks: false, includeArchived: true };
const ALL = { includeForks: true, includeArchived: true };
const NONE = { params: Promise.resolve({}) };
const COUNTS = { stars: 7, forks: 2, open_issues: 0 };

const postgres = setupPostgres();
let world: SyncWorld;
let cookie: string;
let lines: Record<string, unknown>[];

beforeEach(async () => {
  stubWebSettings();
  vi.stubEnv("OWNER_GITHUB_ID", String(OWNER.githubUserId));
  lines = captureLog();
  world = await startSyncWorld(postgres, 0);
  setWorld(world);
  getWebDatabase.mockReturnValue(world.app);
  const token = await signInWithLock(world.app, (tx) => createSession(tx, OWNER));
  cookie = present(sessionCookie(token, APP_URL).split(";")[0]);
  await world.setInstance({ status: "onboarding" });
  return async () => (await webJobs(world.app)).stop({ timeoutMs: 1_000 });
});

const headers = () => ({ "Sec-Fetch-Site": "same-origin", ...newClient(), Cookie: cookie });
const getPreview = (query = "", sent: Record<string, string> = headers()) =>
  previewRoute.GET(
    new Request(new URL(`/api/v1/import-preview${query}`, APP_URL), { headers: sent }),
    NONE,
  );
async function preview(query?: string): Promise<Preview> {
  const answer = await getPreview(query);
  await expectContractResponse(answer.clone(), {
    ...{ method: "GET", path: "/api/v1/import-preview", status: 200 },
  });
  return ((await answer.json()) as { data: Preview }).data;
}
const send = (body: unknown = DEFAULTS, sent: Record<string, string> = headers()) =>
  importRoute.POST(
    new Request(new URL("/api/v1/imports", APP_URL), {
      method: "POST",
      headers: { "Content-Type": "application/json", ...sent },
      body: JSON.stringify(body),
    }),
    NONE,
  );
async function startImport(choices = DEFAULTS): Promise<SyncRun> {
  const answer = await send(choices);
  if (answer.status === 500) throw new Error(JSON.stringify(lines).slice(0, 600));
  await expectContractResponse(answer.clone(), {
    ...{ method: "POST", path: "/api/v1/imports", status: 202 },
  });
  const { data } = (await answer.json()) as { data: SyncRun };
  expect(answer.headers.get("location")).toBe(`/api/v1/sync-runs/${data.id}`);
  return data;
}
async function expectProblem(answer: Response, status: number, code: string, path = "/imports") {
  await expectContractResponse(answer.clone(), {
    ...{ method: path === "/imports" ? "POST" : "GET", path: `/api/v1${path}`, status },
  });
  expect(await answer.json()).toMatchObject({ code });
}

/** Grants with these IDs, without GitHub. */
async function grant(from: number, size: number, values: Partial<Grant> = {}): Promise<number[]> {
  const ids = Array.from({ length: size }, (_, index) => from + index);
  const rows = ids.map((id) => ({
    ...{ githubRepoId: id, fullName: `${OWNER.login}/repo-${id}` },
    ...{ isPrivate: false, isFork: false, isArchived: false, ...values },
  }));
  await world.owner.insert(grantedRepositories).values(rows);
  return ids;
}
type Grant = typeof grantedRepositories.$inferInsert;
/** Repositories at GitHub, and the grants that a reconcile stores for them. */
async function atGithub(size: number): Promise<number[]> {
  const known = world.control.state().repositories.map(({ id }) => id);
  const more = Array.from({ length: size - known.length }, (_, index) =>
    world.control.putRepository({ name: `more-${index}` }),
  );
  const ids = [...known, ...more.map(({ id }) => id)];
  await reconcile();
  return ids;
}
const rows = () => world.owner.select().from(apps).orderBy(asc(apps.githubRepoId));
const repositoryIds = async () => (await rows()).map(({ githubRepoId }) => githubRepoId);
const instance = async () => present((await world.owner.select().from(instanceState))[0]);
const runs = () => world.owner.select().from(syncRuns).orderBy(asc(syncRuns.startedAt));
const backfills = () => world.owner.select().from(starBackfills);
const snapshots = () => world.owner.select().from(metricSnapshots);
const items = () => world.owner.select().from(syncRunItems);
const statuses = async () => (await items()).map(({ status }) => status).toSorted();
const later = () => importLaterGrants({ database: world.app, write: writeWithLock, slotOfApp });
const runTick = () => {
  const context = { ...world.context, ticks: { finished: () => {} } } as unknown as WorkerContext;
  const { signal } = new AbortController();
  return tick(context).run(null, { jobId: "", signal, write: writeWithLock });
};
const everything = async () => ({
  ...{ apps: await rows(), instance: await instance(), runs: await runs(), items: await items() },
  jobs: [await world.queued(SHARED), await world.queued(JOBS.installationReconcile.queue)],
});

describe("the preview", () => {
  test("45 repositories, 3 forks, 2 archived give 42", async () => {
    await grant(1, 40);
    await grant(101, 2, { isFork: true });
    await grant(201, 1, { isFork: true, isArchived: true });
    await grant(301, 1, { isArchived: true });
    await grant(401, 1, { isPrivate: true });
    await world.owner.insert(excludedRepositories).values([{ githubRepoId: 999 }]);
    const [granted, purged] = [45, 1];
    const counts = { granted, purged };
    expect(await preview()).toEqual({
      ...{ ...counts, willImport: 42, excludedForks: 3, excludedArchived: 0 },
    });
    expect(await preview("?includeForks=true")).toEqual({
      ...{ ...counts, willImport: 45, excludedForks: 0, excludedArchived: 0 },
    });
    // The fork that is archived too counts once.
    expect(await preview("?includeForks=false&includeArchived=false")).toEqual({
      ...{ ...counts, willImport: 41, excludedForks: 3, excludedArchived: 1 },
    });
    expect(await preview("?includeForks=true&includeArchived=false")).toEqual({
      ...{ ...counts, willImport: 43, excludedForks: 0, excludedArchived: 2 },
    });
    const run = await startImport();
    expect(run).toMatchObject({ kind: "import", status: "queued", total: 42 });
  });

  test("nothing was granted", async () => {
    expect(await preview()).toEqual({
      ...{ willImport: 0, granted: 0, excludedForks: 0, excludedArchived: 0, purged: 0 },
    });
  });

  test("a purged repository that still has a grant is not counted", async () => {
    await grant(1, 2);
    await world.owner.insert(excludedRepositories).values({ githubRepoId: 1 });
    expect(await preview()).toMatchObject({ willImport: 1, granted: 1, purged: 1 });
  });

  test.each([
    "?includeForks=1",
    "?includeForks=",
    "?other=true",
    "?includeForks=true&includeForks=false",
  ])("a wrong query is refused: %s", async (query) => {
    await expectProblem(await getPreview(query), 422, "validation_failed", "/import-preview");
  });

  test("a stranger learns nothing", async () => {
    await grant(1, 2);
    for (const sent of [newClient(), { ...newClient(), Cookie: "__Host-session=wrong" }]) {
      const answers = [
        await getPreview("", sent),
        await send(DEFAULTS, { ...headers(), ...sent, Cookie: sent.Cookie ?? "" }),
      ];
      for (const answer of answers) {
        expect(answer.status).toBe(401);
        expect(await answer.text()).not.toMatch(/repo-|granted|willImport/);
      }
    }
    expect(await rows()).toEqual([]);
  });
});

describe("start", () => {
  const STATUSES = ["not_installed", "checking", "suspended", "excess_permissions"] as const;
  test.each([...STATUSES, null])("without a connection that works: %s", async (status) => {
    await grant(1, 2);
    if (status) await world.owner.update(githubConnection).set({ status });
    else await world.owner.delete(githubConnection);
    const before = await everything();
    await expectProblem(await getPreview(), 409, "not_connected", "/import-preview");
    await expectProblem(await send(), 409, "not_connected");
    expect(await everything()).toEqual(before);
  });

  test("a body that is not the two choices is refused", async () => {
    await grant(1, 1);
    for (const body of [
      {},
      { includeForks: "true", includeArchived: true },
      { ...DEFAULTS, more: 1 },
    ]) {
      await expectProblem(await send(body), 422, "validation_failed");
    }
    const foreign = { ...headers(), "Sec-Fetch-Site": "cross-site" };
    await expectProblem(await send(DEFAULTS, foreign), 403, "csrf_rejected");
    expect(await rows()).toEqual([]);
  });

  test("each imported app gets the next slot number", async () => {
    await world.setInstance({ nextSlotNumber: 5 });
    await grant(1, 3);
    await grant(9, 1, { isPrivate: true, isArchived: true });
    const before = Date.now();
    await startImport();
    const found = await rows();
    expect(found.map(({ syncSlot }) => syncSlot)).toEqual([5, 6, 7, 8].map(slotOfApp));
    expect(found.map(({ ownerLogin, name }) => `${ownerLogin}/${name}`)).toEqual(
      [1, 2, 3, 9].map((id) => `demo-owner/repo-${id}`),
    );
    expect(found[3]).toMatchObject({ isPrivate: true, isArchived: true, visibility: "visible" });
    expect(found[0]).toMatchObject({ isPrivate: false, isArchived: false, stars: null });
    // The import syncs them now, so the tick waits for their slots, at most one period.
    for (const { nextSyncAt } of found) {
      expect(nextSyncAt.getTime()).toBeGreaterThan(before);
      expect(nextSyncAt.getTime()).toBeLessThanOrEqual(Date.now() + 12 * 60_000);
    }
    expect((await instance()).nextSlotNumber).toBe(9);
  });

  test("the first import sets the status to active", async () => {
    await grant(1, 1);
    await startImport({ includeForks: true, includeArchived: false });
    expect(await instance()).toMatchObject({
      ...{ status: "active", includeForks: true, includeArchived: false },
    });
  });

  test("import items run in the queue app-sync with priority 3", async () => {
    await grant(1, 3);
    await startImport();
    const ids = (await rows()).map(({ id }) => id).toSorted();
    const jobs = await world.queued(SHARED);
    expect(jobs.map(({ priority }) => priority)).toEqual([3, 3, 3]);
    expect(jobs.map(({ data }) => (data as { appId: string }).appId).toSorted()).toEqual(ids);
    expect(await world.queued(SCHEDULED)).toEqual([]);
    expect(await world.queued(JOBS.installationReconcile.queue)).toHaveLength(1);
  });

  test("a second start returns the running import", async () => {
    await grant(1, 2);
    await grant(8, 1, { isFork: true });
    const first = await startImport();
    const before = await everything();
    // Also with other choices, and with a repository that was granted since.
    await grant(3, 1);
    expect((await startImport(ALL)).id).toBe(first.id);
    expect(await everything()).toEqual(before);
  });

  test("two starts at the same moment give one import", async () => {
    await grant(1, 20);
    const answers = await Promise.all([startImport(), startImport(), startImport()]);
    expect(new Set(answers.map(({ id }) => id)).size).toBe(1);
    expect(await runs()).toHaveLength(1);
    expect((await instance()).nextSlotNumber).toBe(20);
    expect(await world.queued(SHARED)).toHaveLength(20);
  });

  test("no app is left out if one was stored just before the start", async () => {
    await grant(1, 2);
    await insertApp(world.database, { githubRepoId: 1, name: "repo-1", ownerLogin: OWNER.login });
    expect((await startImport()).total).toBe(2);
    expect(await items()).toHaveLength(2);
    expect(await repositoryIds()).toEqual([1, 2]);
  });

  test("a new import after the first holds all visible apps that fit, and no hidden one", async () => {
    await grant(1, 3);
    await grant(8, 1, { isFork: true });
    await startImport(ALL);
    await world.owner.update(syncRuns).set({ status: "completed", finishedAt: new Date() });
    await world.owner.update(syncRunItems).set({ status: "succeeded" });
    const hidden = { visibility: "hidden", hiddenAt: new Date() } as const;
    await world.owner.update(apps).set(hidden).where(eq(apps.githubRepoId, 1));
    const second = await startImport();
    expect(second.total).toBe(2);
    expect(await repositoryIds()).toEqual([1, 2, 3, 8]);
    expect((await rows())[0]?.visibility).toBe("hidden");
    expect((await instance()).nextSlotNumber).toBe(4);
  });

  test("after the first import the preview still counts a hidden app, and the run does not", async () => {
    await grant(1, 3);
    await world.setInstance({ status: "active" });
    await later();
    const hidden = { visibility: "hidden", hiddenAt: new Date() } as const;
    await world.owner.update(apps).set(hidden).where(eq(apps.githubRepoId, 1));
    expect(await preview()).toMatchObject({ willImport: 3, granted: 3 });
    expect((await startImport()).total).toBe(2);
  });

  test("with nothing to import nothing is stored", async () => {
    await grant(8, 1, { isFork: true });
    await grant(9, 1);
    await world.owner.insert(excludedRepositories).values({ githubRepoId: 9 });
    const before = await everything();
    await expectProblem(await send(), 409, "no_visible_apps");
    expect(await everything()).toEqual(before);
  });

  test("a purged repository stays out", async () => {
    await grant(1, 3);
    await world.owner.insert(excludedRepositories).values({ githubRepoId: 2 });
    expect((await startImport(ALL)).total).toBe(2);
    expect(await repositoryIds()).toEqual([1, 3]);
  });

  test("a repository whose name another app still has does not stop the others", async () => {
    await grant(1, 2);
    await world.owner.insert(grantedRepositories).values({
      ...present((await world.owner.select().from(grantedRepositories))[0]),
      githubRepoId: 7,
      fullName: "DEMO-owner/REPO-1",
    });
    await insertApp(world.database, { githubRepoId: 50, name: "Repo-2", ownerLogin: "Demo-Owner" });
    expect((await startImport()).total).toBe(1);
    expect(await repositoryIds()).toEqual([1, 50]);
    // Every interval looks for them again, and uses no slot number for one that stays out.
    const { nextSlotNumber } = await instance();
    await later();
    await later();
    expect((await instance()).nextSlotNumber).toBe(nextSlotNumber);
    await world.owner.delete(apps).where(eq(apps.githubRepoId, 50));
    await later();
    expect(await repositoryIds()).toEqual([1, 2]);
  });
});

describe("the whole path", () => {
  /** The gateway fails for these repositories. */
  const failingFor = (names: readonly string[]) =>
    world.watched({
      asked: (_name, request) => {
        const name = request.repository?.name;
        if (name !== undefined && names.includes(name)) throw new GatewayError("server_error");
      },
    });
  const work = async (gateway = world.context.gateway) => {
    const { appSync } = await import("@/worker/handlers/app-sync");
    for (const handler of appSync({ ...world.context, gateway })) await world.jobs.work(handler);
  };
  const ended = (count: number) =>
    vi.waitFor(
      async () => expect((await runs())[0]).toMatchObject({ status: "completed", total: count }),
      UNTIL,
    );

  test("4 failures do not stop 96", async () => {
    const ids = await atGithub(100);
    const names = (await world.owner.select().from(grantedRepositories))
      .slice(10, 14)
      .map(({ fullName }) => present(fullName.split("/")[1]));
    await startImport();
    // Not from the queue, which looks for new jobs only every few seconds.
    const gateway = failingFor(names);
    const queued = (await rows()).map(({ id }) => id);
    while (queued.length > 0) {
      await Promise.all(queued.splice(0, 4).map((appId) => runJob(appId, gateway)));
    }
    await ended(100);
    expect((await runs())[0]).toMatchObject({ succeeded: 96, failed: 4 });
    const found = await rows();
    expect(found).toHaveLength(ids.length);
    expect(
      found
        .filter(({ lastSyncedAt }) => lastSyncedAt === null)
        .map(({ name }) => name)
        .toSorted(),
    ).toEqual(names.toSorted());
    const [event, ...more] = (await world.events()).filter(
      ({ event: name }) => name === "import_completed",
    );
    expect(more).toEqual([]);
    expect(event?.fields).toEqual({
      ...{ repo_count: 100, failed_count: 4, duration_ms: expect.any(Number) as number },
    });
    // The failed ones have no star count yet.
    expect(await backfills()).toHaveLength(96);
  }, 90_000);

  test("the end stores import_completed with repo_count, failed_count and duration_ms", async () => {
    await atGithub(3);
    await startImport();
    await work();
    await ended(3);
    await vi.waitFor(async () => {
      const found = (await world.events()).filter(({ event }) => event === "import_completed");
      expect(found.map(({ fields }) => fields)).toEqual([
        { repo_count: 3, failed_count: 0, duration_ms: expect.any(Number) as number },
      ]);
    }, UNTIL);
  });

  test("a killed import resumes", async () => {
    await atGithub(5);
    await startImport();
    // Two syncs were done. The worker was killed during the third, and the queue lost the rest.
    const [first, second, third] = (await rows()).map(({ id }) => id).toSorted();
    for (const appId of [first, second]) {
      await runJob(present(appId));
    }
    await world.owner
      .update(syncRunItems)
      .set({ status: "running" })
      .where(eq(syncRunItems.appId, present(third)));
    await world.owner.execute(sql`delete from pgboss.job where name = ${SHARED}`);
    expect(await statuses()).toEqual(["running", "succeeded", "succeeded", "waiting", "waiting"]);

    await runTick();
    await work();
    await ended(5);
    expect((await runs())[0]).toMatchObject({ succeeded: 5, failed: 0 });
    expect(await backfills()).toHaveLength(5);
  });

  test("without room in the budget the items say why and until when, and finish later", async () => {
    await atGithub(3);
    await startImport();
    const [appId] = (await rows()).map(({ id }) => id);
    const full = world.watched({
      asked: () => {
        throw new GatewayError("no_budget", { expectedAt: new Date(Date.now() + 60_000) });
      },
    });
    await runJob(present(appId), full);
    const run = await startImport();
    expect(run.status).toBe("running");
    const item = present(run.items.find(({ appId: id }) => id === appId));
    expect(item).toMatchObject({ status: "deferred", deferredReason: "budget" });
    expect(Date.parse(present(item.expectedAt ?? undefined))).toBeGreaterThan(Date.now());
    await runTick();
    await work();
    await ended(3);
  });

  /** One job of the import, as the queue runs it. */
  async function runJob(appId: string, gateway = world.context.gateway): Promise<void> {
    const { appSync } = await import("@/worker/handlers/app-sync");
    const handler = present(
      appSync({ ...world.context, gateway }).find(({ job }) => job.queue === SHARED),
    );
    const { rows: found } = await world.owner.execute<{ id: string }>(sql`
      update pgboss.job set state = 'active'
      where name = ${SHARED} and data->>'appId' = ${appId} returning id`);
    const jobId = present(found[0]).id;
    const { signal } = new AbortController();
    await handler.run({ appId }, { jobId, signal, write: writeWithLock });
    await world.owner.execute(sql`update pgboss.job set state = 'completed' where id = ${jobId}`);
  }

  test("the first snapshot is written", async () => {
    const [id = 0, none = 0] = await atGithub(3);
    world.control.updateRepository({ id, stars: COUNTS.stars, forks: COUNTS.forks });
    world.control.updateRepository({ id: none, stars: 0 });
    await startImport();
    expect(await snapshots()).toEqual([]);
    const [app, empty] = await rows();
    await runJob(present(app).id);
    await runJob(present(empty).id);
    const today = new Date().toISOString().slice(0, 10);
    const found = await snapshots();
    expect(found).toHaveLength(2);
    expect(found.find(({ appId }) => appId === app?.id)).toEqual({
      ...{ appId: app?.id, day: today, stars: 7, forks: 2 },
      ...{ openIssues: expect.any(Number) as number, contributors: null },
    });
    // The same total: pending, or complete if it is 0.
    const totals = (await backfills()).map(({ appId, status, totalAtStart }) => [
      appId,
      status,
      totalAtStart,
    ]);
    expect(new Map(totals.map(([appId, ...rest]) => [appId, rest]))).toEqual(
      new Map<unknown, unknown[]>([
        [app?.id, ["pending", 7]],
        [empty?.id, ["complete", 0]],
      ]),
    );
    // An imported app queues its star backfill, unless there is nothing to read.
    const jobs = await world.queued(JOBS.starBackfill.queue);
    expect(jobs.map(({ data }) => data)).toEqual([{ appId: app?.id }]);
  });
});

describe("later grants", () => {
  test("a repository granted later is imported", async () => {
    const ids = await atGithub(3);
    await startImport();
    const { id } = world.control.putRepository({ name: "later" });
    world.control.putRepository({ name: "a-fork", fork: true });
    const jobs = await world.queued(SHARED);
    await reconcile();
    expect(await repositoryIds()).toEqual([...ids, id]);
    const added = present((await rows()).at(-1));
    expect(added).toMatchObject({ name: "later", syncSlot: slotOfApp(3) });
    // The tick starts it, because it is due, and the running import stays as it is.
    expect(added.nextSyncAt.getTime()).toBeLessThanOrEqual(Date.now());
    expect(await world.queued(SHARED)).toEqual(jobs);
    await runTick();
    const scheduled = await world.queued(SCHEDULED);
    expect(scheduled.map(({ data }) => data)).toEqual([{ appId: added.id }]);
  });

  test("more apps than one statement of PostgreSQL can have", async () => {
    await world.setInstance({ status: "active" });
    await grant(1, 9_500);
    await later();
    expect(await rows()).toHaveLength(9_500);
    expect((await instance()).nextSlotNumber).toBe(9_500);
  });

  test("before the first import nothing is imported", async () => {
    await atGithub(3);
    await reconcile();
    expect(await rows()).toEqual([]);
    expect((await instance()).nextSlotNumber).toBe(0);
  });

  test("a grant is not lost if the worker dies between the list and the app", async () => {
    await world.setInstance({ status: "active" });
    const { id } = world.control.putRepository({ name: "later" });
    let writes = 0;
    const broken: typeof writeWithLock = (_db, lock, write) =>
      writeWithLock(world.owner, lock, async (tx, ...rest) => {
        await tx.delete(instanceState);
        return write(tx, ...rest);
      });
    await expect(
      importLaterGrants({ database: world.app, write: broken, slotOfApp }),
    ).rejects.toThrow("always there");
    const dies: typeof writeWithLock = async (db, lock, write) => {
      const result = await writeWithLock(db, lock, write);
      // The third one is that of the grants: status, grants.
      writes += 1;
      if (writes === 2) throw new Error("killed");
      return result;
    };
    const run = { jobId: "", signal: new AbortController().signal };
    await expect(
      handlerWith(world.connection.gateway).run(null, { ...run, write: dies }),
    ).rejects.toThrow("killed");
    const granted = await world.owner.select().from(grantedRepositories);
    expect(granted.map(({ githubRepoId }) => githubRepoId)).toContain(id);
    expect(await rows()).toEqual([]);
    // The list is the same as before, so nothing in it is new.
    await reconcile();
    expect(await repositoryIds()).toContain(id);
  });

  test("two at the same moment give one app and one slot number", async () => {
    await world.setInstance({ status: "active" });
    await grant(1, 2);
    await Promise.all([later(), later(), later(), later()]);
    expect((await rows()).map(({ syncSlot }) => syncSlot)).toEqual([0, 1].map(slotOfApp));
    expect((await instance()).nextSlotNumber).toBe(2);
  });

  test("the saved choices, a purge and a hidden app are respected", async () => {
    await world.setInstance({ status: "active", includeArchived: false });
    await grant(1, 1);
    await grant(2, 1, { isArchived: true });
    await grant(3, 1, { isFork: true });
    await grant(4, 2);
    await world.owner.insert(excludedRepositories).values({ githubRepoId: 4 });
    const hidden = { visibility: "hidden", hiddenAt: new Date() } as const;
    await insertApp(world.database, { githubRepoId: 5, name: "x", ownerLogin: "y", ...hidden });
    await later();
    expect(await repositoryIds()).toEqual([1, 5]);
    expect((await rows())[1]?.visibility).toBe("hidden");
    await world.setInstance({ includeForks: true, includeArchived: true });
    await later();
    expect(await repositoryIds()).toEqual([1, 2, 3, 5]);
  });

  test("not without a connection that works", async () => {
    await world.setInstance({ status: "active" });
    await grant(1, 1);
    await world.owner.update(githubConnection).set({ status: "suspended" });
    await later();
    expect(await rows()).toEqual([]);
  });
});

describe("at the same time", () => {
  const status = async (answer: Promise<Response>) => (await answer).status;

  test("an import that waits for a deletion writes nothing", async () => {
    await grant(1, 2);
    const race = await deletionFirst(world.database, () => status(send()));
    expect(race.writer).toEqual({ status: "fulfilled", value: 401 });
    expect(race.tablesWithRows).toEqual([]);
    expect(await world.queued(SHARED)).toEqual([]);
  });

  test("a later import that waits for a deletion writes nothing", async () => {
    await world.setInstance({ status: "active" });
    await grant(1, 2);
    const race = await deletionFirst(world.database, later);
    expect(race.tablesWithRows).toEqual([]);
  });

  test("a deletion that waits for an import leaves no app", async () => {
    await grant(1, 2);
    const race = await writerFirst(world.database, apps, () => status(send()));
    expect(race.writer).toEqual({ status: "fulfilled", value: 202 });
    expect(race.tablesWithRows).toEqual([]);
  });

  test.each([
    ["during the body", 0],
    ["after the last check", 1],
  ])(
    "an import from before a deletion does not start in the instance after it: %s",
    async (_name, checks) => {
      await grant(1, 1);
      // The first check is that of the kit, before the body.
      for (let left = checks; left > 0; left--) afterCheck.mockImplementationOnce(async () => {});
      afterCheck.mockImplementationOnce(async () => {
        await deleteWithLock(world.app, async (tx) => {
          await deleteEverything(tx);
          await tx.execute(sql`update instance_state set status = 'active'`);
        });
        await grant(1, 1);
        await world.owner.insert(githubConnection).values({ status: "connected" });
      });
      expect(await status(send())).toBe(401);
      expect(await rows()).toEqual([]);
    },
  );

  /** An app of an earlier import, hidden and never synced, that can be purged. */
  const hiddenApp = async (githubRepoId: number) => {
    const hidden = { visibility: "hidden", hiddenAt: new Date() } as const;
    const name = `repo-${githubRepoId}`;
    return insertApp(world.database, { githubRepoId, name, ownerLogin: OWNER.login, ...hidden });
  };
  const purge = (appId: string) =>
    purgeApp({ appId, requestId: "" }, { db: world.app, checkOwner: () => Promise.resolve() });
  /** Both ways in which an app can be stored. */
  const IMPORTS = [
    ["the first import", async () => void (await startImport()), "onboarding"],
    ["the import of later grants", () => later(), "active"],
  ] as const;

  test.each(IMPORTS)(
    "%s waits for a purge: the repository stays out",
    async (_name, run, state) => {
      await grant(1, 2);
      await world.setInstance({ status: state });
      const appId = await hiddenApp(1);
      const { deletePurged, started } = await world.owner.transaction(async (barrier) => {
        // The purge has the lock on `instance_state` and waits here.
        await barrier.execute(sql`lock table ${excludedRepositories} in share mode`);
        const purging = track(purge(appId));
        const pid = await waitBehind(world.owner, await backendOf(barrier), purging, "exclude");
        const importing = track(run());
        await waitBehind(world.owner, pid, importing, "wait for the purge");
        return { deletePurged: purging, started: importing };
      });
      expect((await deletePurged.settled).status).toBe("fulfilled");
      expect((await started.settled).status).toBe("fulfilled");
      expect(await repositoryIds()).toEqual([2]);
      await reconcileOnly();
      expect(await repositoryIds()).toEqual([2]);
    },
  );

  test.each(IMPORTS)(
    "a purge waits for %s: the repository stays out",
    async (_name, run, state) => {
      await grant(1, 2);
      await world.setInstance({ status: state });
      const appId = await hiddenApp(1);
      const { deletePurged, started } = await world.owner.transaction(async (barrier) => {
        await barrier.execute(sql`lock table ${apps} in share mode`);
        const importing = track(run());
        const pid = await waitBehind(
          world.owner,
          await backendOf(barrier),
          importing,
          "store apps",
        );
        const purging = track(purge(appId));
        await waitBehind(world.owner, pid, purging, "wait for the import");
        return { deletePurged: purging, started: importing };
      });
      expect((await started.settled).status).toBe("fulfilled");
      expect((await deletePurged.settled).status).toBe("fulfilled");
      expect(await repositoryIds()).toEqual([2]);
      await reconcileOnly();
      expect(await repositoryIds()).toEqual([2]);
    },
  );
  /** What a reconcile does after its list, for grants that are not at GitHub. */
  const reconcileOnly = async () => {
    await world.setInstance({ status: "active" });
    await later();
  };

  test.each(IMPORTS)(
    "%s waits for the end of an uninstallation: no app is stored",
    async (name, _run, state) => {
      await grant(1, 2);
      await world.setInstance({ status: state });
      const waiting = await writeWithLock(world.app, WRITE, async (tx) => {
        const started = track<unknown>(name === "the first import" ? send() : later());
        await waitBehind(world.owner, await backendOf(tx), started, "wait for the uninstallation");
        // As the reconcile does it, last of all. No later one deletes an app that comes after this.
        await tx.delete(grantedRepositories);
        const gone = { installationId: null, status: "not_installed" } as const;
        await tx.update(githubConnection).set(gone);
        return { started };
      });
      if (waiting.outcome !== "written") throw new Error("not written");
      expect((await waiting.value.started.settled).status).toBe("fulfilled");
      expect(await rows()).toEqual([]);
      expect(await runs()).toEqual([]);
    },
  );

  test("grants that are gone are not imported, whatever the connection says", async () => {
    await grant(1, 2);
    await world.setInstance({ status: "active" });
    await writeWithLock(world.app, WRITE, async (tx) => {
      const started = track(later());
      await waitBehind(world.owner, await backendOf(tx), started, "wait for the deletion");
      await tx.delete(grantedRepositories).where(eq(grantedRepositories.githubRepoId, 1));
      return { started };
    }).then(async (done) => {
      if (done.outcome === "written") await done.value.started.settled;
    });
    expect(await repositoryIds()).toEqual([2]);
  });
});
