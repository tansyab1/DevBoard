import { asc, eq, sql } from "drizzle-orm";
import { beforeEach, describe, expect, test, vi } from "vitest";
import * as listRoute from "@/app/api/v1/excluded-repositories/route";
import * as readmitRoute from "@/app/api/v1/excluded-repositories/[githubRepoId]/route";
import * as importRoute from "@/app/api/v1/imports/route";
import { syncRuns as runs } from "@/app/api/v1/sync-runs/start-run";
import type * as RequireOwnerModule from "@/features/auth/application/require-owner";
import { sessionCookie } from "@/features/auth/domain/session";
import { createSession } from "@/features/auth/infrastructure/sessions";
import { purgeApp } from "@/features/portfolio/application/purge";
import type * as DatabaseModule from "@/platform/db";
import type { Database } from "@/platform/db";
import { deleteWithLock, signInWithLock } from "@/platform/db/instance-lock";
import { apps, excludedRepositories, githubConnection, syncRuns } from "@/platform/db/schema";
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
import { writeWithLock } from "@/platform/db/instance-lock";
import { startSyncWorld, type SyncWorld } from "./support/app-sync";
import { setupPostgres } from "./support/postgres";
import { at, failing, LIST, reconcile, setWorld } from "./support/reconcile";
import { present } from "./support/schema";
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
interface Page {
  readonly data: components["schemas"]["ExcludedRepository"][];
  readonly meta: components["schemas"]["PageMeta"];
}

const OWNER = asOwner({
  ...{ githubUserId: 1001, login: "demo-owner", displayName: null, avatarUrl: null },
});
const PATH = "/api/v1/excluded-repositories";
const RECONCILE = JOBS.installationReconcile.queue;
/** No repository of the fake GitHub has it. */
const UNKNOWN = 987_654_321;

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
  for (const { id } of world.control.state().repositories) world.control.removeRepository({ id });
  getWebDatabase.mockReturnValue(world.app);
  const token = await signInWithLock(world.app, (tx) => createSession(tx, OWNER));
  cookie = present(sessionCookie(token, APP_URL).split(";")[0]);
  await world.setInstance({ status: "active" });
  return async () => (await webJobs(world.app)).stop({ timeoutMs: 1_000 });
});

const headers = () => ({ "Sec-Fetch-Site": "same-origin", ...newClient(), Cookie: cookie });
const getPage = (query = "", sent: Record<string, string> = headers()) =>
  listRoute.GET(new Request(new URL(`${PATH}${query}`, APP_URL), { headers: sent }), {
    params: Promise.resolve({}),
  });
async function page(query?: string): Promise<Page> {
  const answer = await getPage(query);
  await expectContractResponse(answer.clone(), { method: "GET", path: PATH, status: 200 });
  return (await answer.json()) as Page;
}
const send = (githubRepoId: number | string, sent: Record<string, string> = headers()) =>
  readmitRoute.DELETE(
    new Request(new URL(`${PATH}/${githubRepoId}`, APP_URL), { method: "DELETE", headers: sent }),
    { params: Promise.resolve({ githubRepoId: String(githubRepoId) }) },
  );
const readmitPath = `${PATH}/{githubRepoId}`;
async function readmit(githubRepoId: number): Promise<SyncRun> {
  const answer = await send(githubRepoId);
  if (answer.status === 500) throw new Error(JSON.stringify(lines).slice(0, 600));
  await expectContractResponse(answer.clone(), {
    ...{ method: "DELETE", path: readmitPath, status: 202 },
  });
  const { data } = (await answer.json()) as { data: SyncRun };
  expect(answer.headers.get("location")).toBe(`/api/v1/sync-runs/${data.id}`);
  return data;
}
async function expectProblem(answer: Response, status: number, code: string) {
  await expectContractResponse(answer.clone(), { method: "DELETE", path: readmitPath, status });
  expect(await answer.json()).toMatchObject({ code });
}
const status = async (answer: Promise<Response>) => (await answer).status;

const startImport = (choices: { includeForks: boolean; includeArchived: boolean }) =>
  importRoute.POST(
    new Request(new URL("/api/v1/imports", APP_URL), {
      method: "POST",
      headers: { "Content-Type": "application/json", ...headers() },
      body: JSON.stringify(choices),
    }),
    { params: Promise.resolve({}) },
  );
const exclude = (...ids: number[]) =>
  world.owner.insert(excludedRepositories).values(ids.map((githubRepoId) => ({ githubRepoId })));
const excluded = async () =>
  (
    await world.owner.select().from(excludedRepositories).orderBy(excludedRepositories.githubRepoId)
  ).map(({ githubRepoId }) => githubRepoId);
const rows = () => world.owner.select().from(apps).orderBy(asc(apps.githubRepoId));
const repositoryIds = async () => (await rows()).map(({ githubRepoId }) => githubRepoId);
const storedRuns = () => world.owner.select().from(syncRuns);
const jobs = () => world.queued(RECONCILE);
/** A repository at GitHub that was imported, hidden and purged. */
async function purged(values: object = {}): Promise<number> {
  const { id } = world.control.putRepository({ name: "secret-name", ...values });
  await reconcile();
  const app = present((await rows()).find(({ githubRepoId }) => githubRepoId === id));
  await world.owner
    .update(apps)
    .set({ visibility: "hidden", hiddenAt: new Date() })
    .where(eq(apps.id, app.id));
  await purge(app.id);
  expect(await excluded()).toContain(id);
  expect(await repositoryIds()).not.toContain(id);
  return id;
}
const purge = (appId: string) =>
  purgeApp({ appId, requestId: "" }, { db: world.app, checkOwner: () => Promise.resolve() });

describe("the list", () => {
  test("holds IDs only", async () => {
    const id = await purged();
    const { data, meta } = await page();
    expect(data).toEqual([{ githubRepoId: String(id) }]);
    expect(meta).toEqual({ serverTime: expect.any(String) as string, nextCursor: null, total: 1 });
    expect(JSON.stringify(lines)).not.toContain("secret-name");
  });

  test("is empty at first", async () => {
    expect(await page()).toMatchObject({ data: [], meta: { nextCursor: null, total: 0 } });
  });

  test("pages of 50", async () => {
    // Stored in another order, and with numbers that have another order as text.
    const ids = Array.from({ length: 120 }, (_, index) => index + 1);
    await exclude(...ids.toReversed());
    const seen: string[] = [];
    const sizes: number[] = [];
    let query = "";
    for (let more = true; more;) {
      const { data, meta } = await page(query);
      expect(meta.total).toBe(120);
      seen.push(...data.map(({ githubRepoId }) => githubRepoId));
      sizes.push(data.length);
      more = meta.nextCursor !== null;
      query = `?cursor=${encodeURIComponent(meta.nextCursor ?? "")}`;
    }
    expect(sizes).toEqual([50, 50, 20]);
    expect(seen).toEqual(ids.map(String));
  });

  test("a page that is just full is the last one", async () => {
    await exclude(1, 2, 3, 4);
    const first = await page("?limit=2");
    expect(first.data).toHaveLength(2);
    const last = await page(`?limit=2&cursor=${present(first.meta.nextCursor ?? undefined)}`);
    expect(last.data.map(({ githubRepoId }) => githubRepoId)).toEqual(["3", "4"]);
    expect(last.meta.nextCursor).toBeNull();
  });

  test("a page goes on after its cursor, also if that repository was taken back", async () => {
    await exclude(1, 2, 3);
    const { meta } = await page("?limit=2");
    await readmit(2);
    const rest = await page(`?cursor=${present(meta.nextCursor ?? undefined)}`);
    expect(rest).toMatchObject({ data: [{ githubRepoId: "3" }], meta: { total: 2 } });
  });

  test.each([
    ...["?limit=0", "?limit=101", "?limit=x", "?cursor=", "?cursor=%00", "?cursor=2", "?name=x"],
    `?cursor=${Buffer.from("9".repeat(20)).toString("base64url")}`,
    `?cursor=Mg${"%3D".repeat(511)}`,
  ])("a query that is not right is refused: %s", async (query) => {
    const answer = await getPage(query);
    await expectContractResponse(answer.clone(), { method: "GET", path: PATH, status: 422 });
  });
});

describe("taking a repository back", () => {
  test("removal imports the repository", async () => {
    const id = await purged();
    const other = await purged({ name: "other-secret" });
    await world.owner.delete(syncRuns);
    const before = (await jobs()).length;
    const run = await readmit(id);
    expect(await excluded()).toEqual([other]);
    expect(await jobs()).toHaveLength(Math.max(before, 1));
    // The app comes with the next reconcile, so the run is over and has nothing in it.
    expect(run).toMatchObject({
      ...{ kind: "import", status: "completed", items: [] },
      ...{ total: 0, succeeded: 0, failed: 0, finishedAt: expect.any(String) as string },
    });
    await reconcile();
    expect(await repositoryIds()).toEqual([id]);
    // From scratch: a visible app that was never synced.
    expect(await rows()).toMatchObject([
      { name: "secret-name", visibility: "visible", lastSyncedAt: null, stars: null },
    ]);
    expect((await page()).data).toEqual([{ githubRepoId: String(other) }]);
    expect(JSON.stringify(lines)).not.toContain("secret");
  });

  test("a repository that was renamed in the meantime comes with its new name", async () => {
    const id = await purged();
    world.control.updateRepository({ id, name: "new-name" });
    await readmit(id);
    await reconcile();
    expect(await rows()).toMatchObject([{ githubRepoId: id, name: "new-name" }]);
  });

  test("a fork and an archived one come if the saved choices take them", async () => {
    await world.setInstance({ includeForks: true, includeArchived: true });
    const fork = await purged({ fork: true });
    const archived = await purged({ name: "old", archived: true });
    await readmit(fork);
    await readmit(archived);
    await reconcile();
    expect(await repositoryIds()).toEqual([fork, archived].toSorted((a, b) => a - b));
  });

  // The texts want them here too (R-008, ADR-0007), but nothing remembers that the owner asked for them.
  test("open, question 24: a fork or an archived one stays out if the saved choices leave it out", async () => {
    await world.setInstance({ includeForks: true, includeArchived: true });
    const fork = await purged({ fork: true });
    const archived = await purged({ name: "old", archived: true });
    await world.setInstance({ includeForks: false, includeArchived: false });
    await readmit(fork);
    await readmit(archived);
    await reconcile();
    expect(await excluded()).toEqual([]);
    expect(await repositoryIds()).toEqual([]);
  });

  test("a purged repository stays out of a later import", async () => {
    const id = await purged();
    const other = world.control.putRepository({ name: "other" }).id;
    await reconcile();
    expect(await status(startImport({ includeForks: true, includeArchived: true }))).toBe(202);
    await reconcile();
    expect(await repositoryIds()).toEqual([other]);
    expect(await excluded()).toEqual([id]);
  });

  test("GitHub is away: it is imported by a later reconcile", async () => {
    const id = await purged();
    await readmit(id);
    await reconcile(failing(LIST, new GatewayError("server_error"))).catch(() => {});
    expect(await repositoryIds()).toEqual([]);
    expect(await excluded()).toEqual([]);
    await reconcile();
    expect(await repositoryIds()).toEqual([id]);
  });

  test("one that is not granted any more comes with a later grant", async () => {
    const id = await purged();
    world.control.removeRepository({ id });
    await readmit(id);
    await reconcile();
    expect(await repositoryIds()).toEqual([]);
    world.control.putRepository({ id, name: "secret-name" });
    await reconcile();
    expect(await repositoryIds()).toEqual([id]);
  });

  test("before the first import nothing is imported", async () => {
    const { id } = world.control.putRepository({ name: "secret-name" });
    await exclude(id);
    await world.setInstance({ status: "onboarding" });
    await readmit(id);
    await reconcile();
    expect(await excluded()).toEqual([]);
    expect(await repositoryIds()).toEqual([]);
  });

  test("without a connection that works nothing is imported", async () => {
    const id = await purged();
    await world.owner.update(githubConnection).set({ status: "suspended" });
    await readmit(id);
    expect(await excluded()).toEqual([]);
    expect(await repositoryIds()).toEqual([]);
  });
});

describe("the run of the answer", () => {
  test("it is nobody's active run and holds up no import", async () => {
    await exclude(UNKNOWN);
    world.control.putRepository({ name: "other" });
    await reconcile();
    const { id } = await readmit(UNKNOWN);
    expect(await runs.readActive(world.app)).toBeNull();
    const answer = await startImport({ includeForks: false, includeArchived: true });
    const { data } = (await answer.json()) as { data: SyncRun };
    expect(data).toMatchObject({ kind: "import", status: "queued", total: 1 });
    expect(data.id).not.toBe(id);
    expect((await runs.readActive(world.app))?.id).toBe(data.id);
  });

  test("it is no finished import for the numbers", async () => {
    await exclude(UNKNOWN);
    const { id } = await readmit(UNKNOWN);
    const context = { ...world.context, ticks: { finished: () => {} } } as unknown as WorkerContext;
    const { signal } = new AbortController();
    await tick(context).run(null, { jobId: "", signal, write: writeWithLock });
    expect((await world.events()).filter(({ event }) => event === "import_completed")).toEqual([]);
    expect(await storedRuns()).toMatchObject([{ id, status: "completed", total: 0 }]);
  });

  test("a running import is the answer instead", async () => {
    await exclude(UNKNOWN);
    world.control.putRepository({ name: "other" });
    await reconcile();
    await startImport({ includeForks: false, includeArchived: true });
    const [active] = await storedRuns();
    expect(await readmit(UNKNOWN)).toMatchObject({ id: active?.id, status: "queued", total: 1 });
    expect(await storedRuns()).toHaveLength(1);
    expect(await excluded()).toEqual([]);
  });
});

describe("what is refused", () => {
  const nothingHappened = async (ids: number[]) => {
    expect(await excluded()).toEqual(ids);
    expect(await jobs()).toEqual([]);
    expect(await storedRuns()).toEqual([]);
  };

  test("a repository that is not on the list", async () => {
    await exclude(1);
    for (const id of [2, 0, "99999999999999999999", String(Number.MAX_SAFE_INTEGER)]) {
      await expectProblem(await send(id), 404, "not_found");
    }
    await nothingHappened([1]);
  });

  test("an ID that is no number", async () => {
    await exclude(1);
    for (const id of ["x", "-1", "1.0", "", "1".repeat(21), "1e0"]) {
      await expectProblem(await send(id), 422, "validation_failed");
    }
    await nothingHappened([1]);
  });

  test("a stranger learns nothing and changes nothing", async () => {
    await exclude(4711);
    for (const Cookie of ["", "__Host-session=wrong"]) {
      const sent = { ...headers(), Cookie };
      for (const answer of [await getPage("", sent), await send(4711, sent), await send(1, sent)]) {
        expect(answer.status).toBe(401);
        expect(await answer.text()).not.toContain("4711");
      }
    }
    await nothingHappened([4711]);
  });

  test("a request from another site", async () => {
    await exclude(1);
    const answer = await send(1, { ...headers(), "Sec-Fetch-Site": "cross-site" });
    await expectProblem(answer, 403, "csrf_rejected");
    await nothingHappened([1]);
  });

  test("nothing is changed if the job cannot be stored", async () => {
    await exclude(1);
    const web = await webJobs(world.app);
    vi.spyOn(web, "send").mockRejectedValueOnce(new Error("no queue"));
    expect(await status(send(1))).toBe(500);
    await nothingHappened([1]);
  });
});

describe("at the same time", () => {
  test("of two for one repository, one takes it back and one finds nothing", async () => {
    await exclude(1);
    const answers = await Promise.all([status(send(1)), status(send(1))]);
    expect(answers.toSorted()).toEqual([202, 404]);
    expect(await storedRuns()).toHaveLength(1);
    expect(await jobs()).toHaveLength(1);
  });

  test("two for two repositories both succeed", async () => {
    await exclude(1, 2);
    expect(await Promise.all([status(send(1)), status(send(2))])).toEqual([202, 202]);
    expect(await excluded()).toEqual([]);
    expect(await jobs()).toHaveLength(1);
  });

  test("a purge that is not finished yet has nothing to take back", async () => {
    const { id } = world.control.putRepository({ name: "secret-name" });
    await reconcile();
    const { id: appId } = present((await rows())[0]);
    await world.owner.update(apps).set({ visibility: "hidden", hiddenAt: new Date() });
    const { purging, answer } = await world.owner.transaction(async (barrier) => {
      // The purge has written its exclusion and waits here.
      await barrier.execute(sql`select 1 from ${apps} for key share`);
      const started = track(purge(appId));
      await waitBehind(world.owner, await backendOf(barrier), started, "delete the app");
      return { purging: started, answer: await send(id) };
    });
    await expectProblem(answer, 404, "not_found");
    expect((await purging.settled).status).toBe("fulfilled");
    expect(await excluded()).toEqual([id]);
    await reconcile();
    expect(await repositoryIds()).toEqual([]);
  });

  test("a repository that is taken back during a reconcile comes with the next one", async () => {
    const id = await purged();
    const during = async () => {
      await readmit(id);
    };
    await reconcile(at(LIST, { answered: during }));
    // Its job is in the queue, whatever the running one still saw.
    expect(await jobs()).toHaveLength(1);
    await reconcile();
    expect(await repositoryIds()).toEqual([id]);
  });

  test("a re-import that waits for a deletion queues nothing", async () => {
    await exclude(1);
    const race = await deletionFirst(world.database, () => status(send(1)));
    expect(race.writer).toEqual({ status: "fulfilled", value: 401 });
    expect(race.tablesWithRows).toEqual([]);
    expect(await jobs()).toEqual([]);
  });

  test("a deletion that waits for a re-import leaves nothing", async () => {
    await exclude(1);
    const race = await writerFirst(world.database, syncRuns, () => status(send(1)));
    expect(race.writer).toEqual({ status: "fulfilled", value: 202 });
    expect(race.tablesWithRows).toEqual([]);
  });

  test("one from before a deletion takes nothing back in the instance after it", async () => {
    await exclude(1);
    // The first check is that of the kit.
    afterCheck.mockImplementationOnce(async () => {});
    afterCheck.mockImplementationOnce(async () => {
      await deleteWithLock(world.app, async (tx) => {
        await deleteEverything(tx);
        await tx.execute(sql`update instance_state set status = 'active'`);
      });
      await exclude(1);
    });
    await expectProblem(await send(1), 401, "unauthenticated");
    expect(await excluded()).toEqual([1]);
    expect(await jobs()).toEqual([]);
  });
});
