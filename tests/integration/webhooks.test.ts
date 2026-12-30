import { eq, sql } from "drizzle-orm";
import { spawn, type ChildProcess } from "node:child_process";
import { createHmac, randomUUID } from "node:crypto";
import { once } from "node:events";
import { cpSync, mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { request as httpRequest, type IncomingMessage } from "node:http";
import { createRequire } from "node:module";
import { join, resolve } from "node:path";
import {
  afterAll,
  beforeAll,
  beforeEach,
  describe,
  expect,
  onTestFinished,
  test,
  vi,
} from "vitest";
import { POST } from "@/app/api/webhooks/github/route";
import type * as DatabaseModule from "@/platform/db";
import { openDatabase, type Database } from "@/platform/db";
import {
  apps,
  excludedRepositories,
  githubConnection,
  instanceState,
  ownerProfile,
  rateLimitState,
  webhookDeliveries,
} from "@/platform/db/schema";
import { MAX_WEBHOOK_READS, WEBHOOK_BODY_LIMIT } from "@/platform/http/body";
import { securityHeaders } from "@/platform/http/security-headers";
import { JOBS, webJobs } from "@/platform/jobs";
import { logger } from "@/platform/logging";
import { watchOutput } from "@/tests/helpers/child-output";
import { expectContractResponse } from "@/tests/helpers/contract";
import { deletionFirst, track, writerFirst } from "@/tests/support/deletion-race";
import { INSTALLATION_ID } from "@/tools/fake-github/app";
import { startFakeGithub } from "@/tools/fake-github/server";
import { activeInstance, jobRows, queue, UNTIL } from "./support/jobs";
import { setupPostgres, type TestDatabase } from "./support/postgres";
import { proxyTo, type CleanUps } from "./support/proxy";
import { insertApp, present } from "./support/schema";
import { captureLog, newClient, stubWebSettings } from "./support/web";
import { startReal, temporaryFile, workerSettings } from "./support/worker";
import { setupBundle } from "./support/worker-bundle";

const { getWebDatabase } = vi.hoisted(() => ({ getWebDatabase: vi.fn<() => Database>() }));
vi.mock("@/platform/db", async (importOriginal) => ({
  ...(await importOriginal<typeof DatabaseModule>()),
  getWebDatabase,
}));

const PATH = "/api/webhooks/github";
/** Thrown away with the test. */
const SECRET = randomUUID();
const REPOSITORY = 7_001;
/** In every payload. None of it may reach a log line, an answer or a table. */
const MARKER = "marker-of-the-payload";
const SYNC_EVENTS = [
  "repository",
  "push",
  "release",
  "issues",
  "issue_comment",
  "pull_request",
  "pull_request_review",
];
const SYNC = JOBS.appSync.queue;
const RECONCILE = JOBS.installationReconcile.queue;
const [SYNC_QUEUED, RECONCILE_QUEUED, IGNORED] = ["sync_queued", "reconcile_queued", "ignored"];

const postgres = setupPostgres();
const bundle = setupBundle();
let database: TestDatabase;
let db: Database;
let lines: Record<string, unknown>[];
let events: unknown[];

const sign = (body: string | Uint8Array, secret: string = SECRET) =>
  `sha256=${createHmac("sha256", secret).update(body).digest("hex")}`;

const payloadOf = (repositoryId?: number, more: object = {}) => ({
  action: "opened",
  installation: { id: INSTALLATION_ID },
  ...(repositoryId !== undefined && {
    repository: { id: repositoryId, full_name: `${MARKER}/secret`, private: true },
  }),
  sender: { login: MARKER },
  ...more,
});

interface Delivery {
  readonly event?: string;
  readonly id?: string;
  /** Text goes out as it is. */
  readonly payload?: unknown;
  readonly signature?: string | null;
  /** Replaces a header, or leaves it out. */
  readonly headers?: Record<string, string | null>;
}

function requestOf({ event = "issues", id = randomUUID(), payload, ...rest }: Delivery): Request {
  const given = payload ?? payloadOf(REPOSITORY);
  const body = typeof given === "string" ? given : JSON.stringify(given);
  const headers = new Headers({
    Host: "devboard.test",
    "Content-Type": "application/json",
    "X-GitHub-Event": event,
    "X-GitHub-Delivery": id,
    ...newClient(),
  });
  const { signature = sign(body) } = rest;
  if (signature !== null) headers.set("X-Hub-Signature-256", signature);
  for (const [name, value] of Object.entries(rest.headers ?? {})) {
    if (value === null) headers.delete(name);
    else headers.set(name, value);
  }
  return new Request(`https://devboard.test${PATH}`, { method: "POST", headers, body });
}

/** Sends a delivery to the route itself, and checks the answer against the contract. */
async function deliver(delivery: Delivery = {}, status = 202): Promise<Response> {
  const answer = await POST(requestOf(delivery), { params: Promise.resolve({}) });
  await expectContractResponse(answer.clone(), { method: "POST", path: PATH, status });
  expect(await answer.clone().text()).not.toContain(MARKER);
  if (status === 202) expect(await answer.clone().text()).toBe("");
  return answer;
}

/** As many at once as the kit reads. With one more, the oldest gets a 429, which GitHub does not repeat. */
async function burst(length: number, make: (number: number) => Delivery): Promise<void> {
  const deliveries = Array.from({ length }, (_, number) => make(number));
  while (deliveries.length > 0) {
    const group = deliveries.splice(0, MAX_WEBHOOK_READS);
    await Promise.all(group.map((delivery) => deliver(delivery)));
  }
}

const outcomes = async () =>
  (await db.select().from(webhookDeliveries).orderBy(webhookDeliveries.receivedAt)).map(
    ({ event, outcome }) => ({ event, outcome }),
  );
const jobsIn = async (name: string) => (await jobRows(db, name)).map(({ state }) => state);
const allJobs = async () =>
  (await db.execute<{ name: string }>(sql`select name from pgboss.job`)).rows.map((r) => r.name);

async function expectNothingStored(): Promise<void> {
  expect(await outcomes()).toEqual([]);
  expect(await allJobs()).toEqual([]);
}

beforeEach(async () => {
  stubWebSettings();
  vi.stubEnv("GITHUB_WEBHOOK_SECRET", SECRET);
  lines = captureLog();
  events = [];
  vi.spyOn(logger, "audit").mockImplementation((_message, fields) => void events.push(fields));
  database = await activeInstance(postgres);
  db = database.app;
  getWebDatabase.mockReturnValue(db);
  onTestFinished(async () => {
    await (await webJobs(db)).stop({ timeoutMs: 1_000 });
    // The rule holds for every test: nothing of a payload is stored or printed, and no secret.
    expect(JSON.stringify([lines, events])).not.toMatch(new RegExp(`${MARKER}|${SECRET}`));
  });
});

describe("a signed delivery", () => {
  test.for(SYNC_EVENTS)("%s queues a sync of its app, and of no other", async (event) => {
    const appId = await insertApp(database, { githubRepoId: REPOSITORY });
    await insertApp(database, { githubRepoId: REPOSITORY + 1 });
    await deliver({ event });
    expect((await jobRows(db, SYNC)).map(({ data }) => data)).toEqual([{ appId }]);
    expect(await allJobs()).toEqual([SYNC]);
    expect(await outcomes()).toEqual([{ event, outcome: SYNC_QUEUED }]);
  });

  test("a webhook sync runs in the queue app-sync with priority 5", async () => {
    await insertApp(database, { githubRepoId: REPOSITORY });
    await deliver();
    expect(await jobRows(db, "app-sync")).toMatchObject([{ state: "created", priority: 5 }]);
  });

  test("a waiting refresh of the owner keeps its priority, and a waiting import is raised", async () => {
    const jobs = await webJobs(db);
    const manual = await insertApp(database, { githubRepoId: REPOSITORY });
    const imported = await insertApp(database, { githubRepoId: REPOSITORY + 1 });
    await queue(jobs, db, manual, "manual");
    await queue(jobs, db, imported, "import");
    await deliver();
    await deliver({ payload: payloadOf(REPOSITORY + 1) });
    const found = await jobRows(db, SYNC);
    expect(found.map(({ priority }) => priority)).toEqual([10, 5]);
  });

  test("it writes no data of an app", async () => {
    await insertApp(database, { githubRepoId: REPOSITORY });
    const before = await db.select().from(apps);
    await deliver({ event: "repository", payload: payloadOf(REPOSITORY, { action: "deleted" }) });
    expect(await db.select().from(apps)).toEqual(before);
  });

  test("a repeated ID does nothing", async () => {
    await insertApp(database, { githubRepoId: REPOSITORY });
    const id = randomUUID();
    await deliver({ id });
    await db.execute(sql`delete from pgboss.job`);
    // Also with another event, and with the ID in capitals.
    await deliver({ id });
    await deliver({ id: id.toUpperCase(), event: "installation" });
    expect(await outcomes()).toEqual([{ event: "issues", outcome: SYNC_QUEUED }]);
    expect(await allJobs()).toEqual([]);
  });

  test("the same delivery many times at once acts once", async () => {
    await insertApp(database, { githubRepoId: REPOSITORY });
    const id = randomUUID();
    await burst(8, () => ({ id }));
    expect(await outcomes()).toHaveLength(1);
    expect(await jobsIn(SYNC)).toEqual(["created"]);
  });

  test.for([
    ["be stored", "webhook_deliveries"],
    ["queue its job", "pgboss.job_common"],
  ] as const)(
    "a delivery that could not %s is accepted when GitHub sends it again",
    async ([, table]) => {
      await insertApp(database, { githubRepoId: REPOSITORY });
      const id = randomUUID();
      const target = sql.raw(table);
      await webJobs(db);
      await database.owner.execute(sql`revoke insert on ${target} from devboard_app`);
      await deliver({ id }, 500);
      await expectNothingStored();
      await database.owner.execute(sql`grant insert on ${target} to devboard_app`);
      await deliver({ id });
      expect(await outcomes()).toEqual([{ event: "issues", outcome: SYNC_QUEUED }]);
      expect(await jobsIn(SYNC)).toEqual(["created"]);
    },
  );

  test("50 deliveries give one more sync", async () => {
    const appId = await insertApp(database, { githubRepoId: REPOSITORY });
    await queue(await webJobs(db), db, appId);
    await database.owner.execute(sql`update pgboss.job set state = 'active'`);
    await burst(50, (number) => ({ event: SYNC_EVENTS[number % SYNC_EVENTS.length] }));
    expect((await jobsIn(SYNC)).toSorted()).toEqual(["active", "created"]);
    expect(await outcomes()).toHaveLength(50);
  });

  test("100 deliveries without a running sync give one", async () => {
    await insertApp(database, { githubRepoId: REPOSITORY });
    await burst(100, () => ({}));
    expect(await jobsIn(SYNC)).toEqual(["created"]);
  });
});

describe("nothing to sync", () => {
  test("a hidden, purged, excluded or unknown repository syncs nothing", async () => {
    const hidden = { visibility: "hidden", hiddenAt: new Date() } as const;
    await insertApp(database, { githubRepoId: REPOSITORY, ...hidden });
    await db.insert(excludedRepositories).values({ githubRepoId: REPOSITORY + 1 });
    // The last one belongs to another installation, of an account that DevBoard does not know.
    const stranger = { installation: { id: 99, account: { id: 98 } } };
    await deliver();
    await deliver({ payload: payloadOf(REPOSITORY + 1) });
    await deliver({ payload: payloadOf(REPOSITORY + 2, stranger) });
    expect(await outcomes()).toEqual(Array(3).fill({ event: "issues", outcome: IGNORED }));
    expect(await allJobs()).toEqual([]);
  });

  test("an event that names no repository syncs nothing", async () => {
    await insertApp(database, { githubRepoId: REPOSITORY });
    await deliver({ payload: payloadOf() });
    await deliver({ payload: { repository: null } });
    expect(await outcomes()).toEqual(Array(2).fill({ event: "issues", outcome: IGNORED }));
    expect(await allJobs()).toEqual([]);
  });

  test.for([
    ["star", "star"],
    ["ping", "ping"],
    ["constructor", "constructor"],
    // The table holds only names like those of GitHub.
    ["Issues", "other"],
    ["x".repeat(64), "other"],
  ])("the unknown event %s is accepted and ignored", async ([event, stored]) => {
    await insertApp(database, { githubRepoId: REPOSITORY });
    await deliver({ event: present(event) });
    expect(await outcomes()).toEqual([{ event: stored, outcome: IGNORED }]);
    expect(await allJobs()).toEqual([]);
  });
});

describe("a change of the access", () => {
  test.for(["installation", "installation_repositories"])(
    "installation events only queue a reconcile: %s",
    async (event) => {
      await insertApp(database, { githubRepoId: REPOSITORY });
      const before = await db.select().from(apps);
      const removed = { action: "removed", repositories_removed: [{ id: REPOSITORY }] };
      await deliver({ event, payload: payloadOf(REPOSITORY, removed) });
      await deliver({ event, payload: payloadOf(undefined, { action: "deleted" }) });
      expect(await allJobs()).toEqual([RECONCILE]);
      expect(await db.select().from(apps)).toEqual(before);
      expect(await outcomes()).toEqual(Array(2).fill({ event, outcome: RECONCILE_QUEUED }));
    },
  );

  test("an installation delivery with new_permissions_accepted queues a reconcile", async () => {
    const accepted = payloadOf(undefined, { action: "new_permissions_accepted" });
    await deliver({ event: "installation", payload: accepted });
    expect(await jobsIn(RECONCILE)).toEqual(["created"]);
  });

  test("many of them during a reconcile give one more", async () => {
    await deliver({ event: "installation" });
    await database.owner.execute(sql`update pgboss.job set state = 'active'`);
    await burst(20, () => ({ event: "installation" }));
    expect((await jobsIn(RECONCILE)).toSorted()).toEqual(["active", "created"]);
  });
});

describe("a refused delivery", () => {
  const body = JSON.stringify(payloadOf(REPOSITORY));
  const changed = body.replace("opened", "openee");
  const REFUSED: readonly (readonly [string, Delivery, number, string])[] = [
    ["unsigned", { signature: null }, 401, "missing_signature"],
    ["signed with nothing", { signature: "" }, 401, "missing_signature"],
    ["signed with another secret", { signature: sign(body, "other") }, 401, "wrong_signature"],
    [
      "changed by one byte after signing",
      { payload: changed, signature: sign(body) },
      401,
      "wrong_signature",
    ],
    [
      "larger than 5 MB",
      { payload: `"${"x".repeat(WEBHOOK_BODY_LIMIT)}"`, signature: sign(body) },
      413,
      "too_large",
    ],
    ["signed twice", { signature: `${sign(body)}, ${sign(body)}` }, 401, "wrong_signature"],
    ["signed without the method", { signature: sign(body).slice(7) }, 401, "wrong_signature"],
    ["signed with SHA-1", { signature: `sha1=${"a".repeat(40)}` }, 401, "wrong_signature"],
    ["signed with half of it", { signature: sign(body).slice(0, 39) }, 401, "wrong_signature"],
    ["signed with one digit more", { signature: `${sign(body)}0` }, 401, "wrong_signature"],
    ["signed with no digits", { signature: `sha256=${"z".repeat(64)}` }, 401, "wrong_signature"],
    // The signature comes before the parser.
    ["no JSON and signed wrongly", { payload: "{", signature: sign(body) }, 401, "wrong_signature"],
  ];

  test.for(REFUSED)("%s", async ([, delivery, status, reason]) => {
    await insertApp(database, { githubRepoId: REPOSITORY });
    await deliver(delivery, status);
    await expectNothingStored();
    expect(events).toMatchObject([{ action: "webhook_refusal", reason }]);
  });

  test("a bad signature records one security event", async () => {
    await deliver({ signature: sign(body, "other") }, 401);
    const requestId = expect.any(String) as string;
    const refusal = { action: "webhook_refusal", reason: "wrong_signature" };
    expect(events).toEqual([{ ...refusal, actor: "unverified", result: "refused", requestId }]);
  });

  test("a body of exactly 5 MB is accepted", async () => {
    const text = JSON.stringify(payloadOf(REPOSITORY));
    await deliver({ payload: text.padEnd(WEBHOOK_BODY_LIMIT) });
    expect(await outcomes()).toHaveLength(1);
  });

  const [ID, EVENT] = ["X-GitHub-Delivery", "X-GitHub-Event"];
  const MALFORMED: readonly (readonly [string, Delivery, number])[] = [
    ["no JSON", { payload: "{" }, 400],
    ["empty", { payload: "" }, 400],
    ["no object", { payload: "[]" }, 422],
    ["a repository without a number", { payload: { repository: { id: "7001" } } }, 422],
    ["a repository with a fraction", { payload: { repository: { id: 1.5 } } }, 422],
    ["a repository that is too large", { payload: `{"repository":{"id":1e400}}` }, 422],
    ["no ID", { headers: { [ID]: null } }, 422],
    ["an ID that is none", { headers: { [ID]: MARKER } }, 422],
    ["two IDs", { headers: { [ID]: `${randomUUID()}, ${randomUUID()}` } }, 422],
    ["no event", { headers: { [EVENT]: null } }, 422],
    ["an empty event", { headers: { [EVENT]: "" } }, 422],
    ["an event that is too long", { headers: { [EVENT]: "x".repeat(65) } }, 422],
  ];

  test.for(MALFORMED)("signed, but with %s", async ([, delivery, status]) => {
    await insertApp(database, { githubRepoId: REPOSITORY });
    await deliver(delivery, status);
    await expectNothingStored();
    expect(events).toEqual([]);
  });

  test.for([undefined, ""])("no secret gives 404: %j", async (secret) => {
    vi.stubEnv("GITHUB_WEBHOOK_SECRET", secret);
    vi.resetModules();
    const { POST: fresh } = await import("@/app/api/webhooks/github/route");
    for (const signature of [sign("{}", ""), sign("{}"), null]) {
      const answer = await fresh(requestOf({ payload: "{}", signature }), {
        params: Promise.resolve({}),
      });
      await expectContractResponse(answer, { method: "POST", path: PATH, status: 404 });
    }
    await expectNothingStored();
  });
});

describe("the state of the instance", () => {
  test("while the instance is unconfigured a delivery stores nothing", async () => {
    await insertApp(database, { githubRepoId: REPOSITORY });
    await database.owner.update(instanceState).set({ status: "unconfigured" });
    await deliver();
    await deliver({ event: "installation" });
    await expectNothingStored();
  });

  test("a delivery that waits for a deletion stores nothing", async () => {
    await insertApp(database, { githubRepoId: REPOSITORY });
    await webJobs(db);
    const { writer, tablesWithRows } = await deletionFirst(database, () => deliver());
    expect(writer).toMatchObject({ status: "fulfilled" });
    expect(tablesWithRows).toEqual([]);
    expect(await allJobs()).toEqual([]);
  });

  test("a deletion that waits for a delivery deletes it", async () => {
    await insertApp(database, { githubRepoId: REPOSITORY });
    await webJobs(db);
    const race = await writerFirst(database, webhookDeliveries, () => deliver());
    expect(race.writer).toMatchObject({ status: "fulfilled" });
    expect(race.tablesWithRows).toEqual([]);
    expect(await allJobs()).toEqual([]);
  });

  test("a purge at the same moment leaves no job for the app", async () => {
    const id = await insertApp(database, { githubRepoId: REPOSITORY });
    await webJobs(db);
    const running = await database.owner.transaction(async (tx) => {
      await tx.delete(apps).where(eq(apps.id, id));
      const delivery = track(deliver());
      await vi.waitUntil(async () => {
        const { rows } = await db.execute(
          sql`select 1 from pg_stat_activity where datname = current_database() and wait_event_type = 'Lock'`,
        );
        return rows.length > 0;
      }, UNTIL);
      return { delivery };
    });
    expect(await running.delivery.settled).toMatchObject({ status: "fulfilled" });
    expect(await outcomes()).toEqual([{ event: "issues", outcome: IGNORED }]);
    expect(await allJobs()).toEqual([]);
  });

  /** GitHub waits for 10 seconds. */
  async function expectQuickFailure(): Promise<void> {
    const startedAt = performance.now();
    await deliver({}, 500);
    expect(performance.now() - startedAt).toBeLessThan(9_500);
    expect(lines).toMatchObject([{ msg: "request", status: 500, level: "error" }]);
  }

  test("a database that is away gives a quick 500", async () => {
    const gone = openDatabase("web", {
      environment: "test",
      databaseUrl: "postgres://devboard_app:fake@127.0.0.1:1/devboard",
    });
    onTestFinished(() => gone.$client.end());
    getWebDatabase.mockReturnValue(gone);
    await expectQuickFailure();
  });

  test("a database that falls silent gives a 500 before GitHub gives up", async () => {
    const cleanUps: CleanUps = [];
    const { url, state } = await proxyTo(database.appUrl, cleanUps);
    const slow = openDatabase("web", { environment: "test", databaseUrl: url });
    onTestFinished(async () => {
      for (const cleanUp of cleanUps.toReversed()) await cleanUp();
      await slow.$client.end();
    });
    getWebDatabase.mockReturnValue(slow);
    await deliver();
    lines.length = 0;
    state.isSilent = true;
    await expectQuickFailure();

    // The work still waits. When it fails after the answer, the log says why, and nothing of the delivery.
    for (const cleanUp of cleanUps.splice(0).toReversed()) await cleanUp();
    await vi.waitUntil(() => lines.length > 1, UNTIL);
    expect(lines).toHaveLength(2);
    expect(lines[1]).toMatchObject({
      level: "error",
      msg: "a delivery failed after its answer",
      requestId: lines[0]?.requestId,
    });
    expect(lines[1]).toHaveProperty("err.class");
    expect(JSON.stringify(lines[1])).not.toContain(String(REPOSITORY));
  });
});

describe("with a real worker", () => {
  test("valid within 60 seconds", { timeout: 180_000 }, async ({ onTestFinished: onFinished }) => {
    const { owner } = database;
    const fake = await startFakeGithub();
    onFinished(() => fake.close());
    await owner
      .insert(githubConnection)
      .values({ installationId: INSTALLATION_ID, status: "connected" });
    await owner.insert(ownerProfile).values({ githubUserId: 1_000_001, login: "test--owner" });
    const later = new Date(Date.now() + 10 * 60_000);
    const bucket = { limit: 5_000, used: 0, resetAt: later, scheduledTokens: 60 };
    await owner.insert(rateLimitState).values([
      { resource: "rest", ...bucket, refilledAt: new Date() },
      { resource: "graphql", ...bucket, refilledAt: new Date() },
    ]);
    const { accounts, repositories } = fake.control.state();
    const before = new Date(Date.now() - 60_000);
    const ids: number[] = [];
    for (const { id, ownerId, name } of repositories.slice(0, 2)) {
      const { login } = present(accounts.find((account) => account.id === ownerId));
      const known = { githubRepoId: id, ownerLogin: login, name };
      await insertApp(database, { ...known, lastSyncedAt: before, nextSyncAt: later });
      ids.push(id);
    }
    const keyFile = temporaryFile(fake.credentials.privateKey, onFinished);
    const worker = startReal({
      bundle: bundle(),
      settings: {
        ...workerSettings(database.appUrl, keyFile),
        GITHUB_APP_ID: fake.credentials.appId,
        GITHUB_API_URL: fake.urls.api,
        GITHUB_WEB_URL: fake.urls.web,
      },
      onFinished,
    });
    await worker.said("the worker works");

    await deliver({ payload: payloadOf(ids[0]) });
    const syncedApps = async () =>
      (await db.select().from(apps))
        .filter(({ lastSyncedAt }) => Number(lastSyncedAt) > before.getTime())
        .map(({ githubRepoId }) => githubRepoId);
    await vi.waitUntil(async () => (await syncedApps()).length > 0, UNTIL);
    expect(await syncedApps()).toEqual([ids[0]]);
    expect(worker.output()).not.toContain(MARKER);
  });
});

const ROOT = resolve(import.meta.dirname, "../..");
const NEXT = createRequire(import.meta.url).resolve("next/dist/bin/next");
const SOURCES = [
  ...["app", "components", "db", "features", "hooks", "i18n", "lib", "messages", "platform"],
  ...["instrumentation.ts", "package.json", "postcss.config.mjs", "proxy.ts"],
];

/** The real route in a production build, as `pnpm start` runs it, on a free port. */
describe("on a production build", () => {
  const APP_URL = "http://localhost:3000";
  const OWN = "localhost:3000";
  const children: ChildProcess[] = [];
  let folder: string;
  let port: number;
  let stored: TestDatabase;

  beforeAll(async () => {
    stored = await activeInstance(postgres);
    mkdirSync(join(ROOT, "dist"), { recursive: true });
    folder = mkdtempSync(join(ROOT, "dist/webhooks-"));
    const filter = (path: string) => !/\.test\.tsx?$/.test(path);
    for (const name of SOURCES) {
      cpSync(join(ROOT, name), join(folder, name), { recursive: true, filter });
    }
    cpSync(join(ROOT, "next.config.ts"), join(folder, "own.config.ts"));
    const config = `import own from "./own.config.ts";
      export default { ...own, typescript: { ignoreBuildErrors: true },
        turbopack: { ...own.turbopack, root: ${JSON.stringify(ROOT)} } };`;
    writeFileSync(join(folder, "next.config.ts"), config);
    const compilerOptions = { jsx: "react-jsx", paths: { "@/*": ["./*"] } };
    writeFileSync(join(folder, "tsconfig.json"), JSON.stringify({ compilerOptions }));
    symlinkSync(join(ROOT, "node_modules"), join(folder, "node_modules"));

    const env = {
      PATH: process.env.PATH,
      NODE_ENV: "production" as const,
      NEXT_TELEMETRY_DISABLED: "1",
      DEVBOARD_ENV: "test",
      APP_URL,
      DATABASE_URL: stored.appUrl,
      OWNER_GITHUB_ID: "1000001",
      GITHUB_APP_ID: "2000002",
      GITHUB_APP_SLUG: "octo-app",
      GITHUB_CLIENT_ID: "Iv1.octo",
      GITHUB_CLIENT_SECRET: "fake",
      GITHUB_WEBHOOK_SECRET: SECRET,
      TRUSTED_PROXY_HOPS: "1",
    };
    const next = (...args: string[]) => {
      const child = spawn(process.execPath, [NEXT, ...args], { cwd: folder, env });
      children.push(child);
      return watchOutput(child);
    };
    const { exited, output } = next("build");
    expect(await exited, output()).toBe(0);
    const web = next("start", "-H", "127.0.0.1", "-p", "0");
    port = Number(await web.until((text) => /http:\/\/127\.0\.0\.1:(\d+)/.exec(text)?.[1]));
  });
  afterAll(() => {
    for (const child of children) if (child.exitCode === null) child.kill("SIGKILL");
    if (folder) rmSync(folder, { recursive: true, force: true });
  });

  /** Opens a request. `fetch()` could send neither a foreign `Host` nor half of a body. */
  function open(method: string, headers: Record<string, string | number>) {
    const all = { Host: OWN, ...newClient(), ...headers };
    return httpRequest({
      ...{ host: "127.0.0.1", port, method, path: PATH, headers: all, agent: false },
    });
  }
  async function read(answer: IncomingMessage) {
    const chunks: Buffer[] = [];
    for await (const chunk of answer) chunks.push(chunk as Buffer);
    return { ...answer, status: answer.statusCode, text: Buffer.concat(chunks).toString() };
  }
  async function ask(method: string, headers: Record<string, string | number>, body = "") {
    const request = open(method, headers);
    const answered = once(request, "response") as Promise<[IncomingMessage]>;
    request.end(body);
    const [answer] = await answered;
    const { headers: received } = answer;
    return { ...(await read(answer)), headers: received };
  }
  const signed = (body: string, id: string = randomUUID()) => ({
    "Content-Type": "application/json",
    "Content-Length": Buffer.byteLength(body),
    "X-GitHub-Event": "issues",
    "X-GitHub-Delivery": id,
    "X-Hub-Signature-256": sign(body),
  });
  const hasSecurityHeaders = (headers: IncomingMessage["headers"]) => {
    const policy = String(headers["content-security-policy"]);
    const nonce = /'nonce-([^']+)'/.exec(policy)?.[1] ?? "none";
    return securityHeaders(APP_URL, nonce).every(
      ([name, value]) => headers[name.toLowerCase()] === value,
    );
  };
  const deliveriesOf = async () => (await stored.app.select().from(webhookDeliveries)).length;

  test("60 deliveries that stop are closed, and a real one is answered meanwhile", async () => {
    const body = JSON.stringify(payloadOf(REPOSITORY));
    // The first real one starts pg-boss.
    expect((await ask("POST", signed(body), body)).status).toBe(202);
    const before = await deliveriesOf();

    let closed = 0;
    for (let number = 0; number < 60; number += 1) {
      const request = open("POST", signed(body));
      request.on("error", () => {}).on("response", (answer) => answer.resume());
      request.on("close", () => (closed += 1));
      request.write("{");
      await once(request, "socket");
    }
    // Only as many as the kit reads at once stay open.
    await vi.waitUntil(() => closed >= 60 - MAX_WEBHOOK_READS, UNTIL);
    expect(closed).toBeLessThan(60);
    expect((await ask("POST", signed(body), body)).status).toBe(202);
    expect(closed).toBeLessThan(60);
    await vi.waitUntil(() => closed === 60, { timeout: 20_000, interval: 50 });
    expect(await deliveriesOf()).toBe(before + 1);
  });

  test("every method on /api/webhooks/github, with and without X-Hub-Signature-256, gets the security headers or an answer without a body", async () => {
    const before = await deliveriesOf();
    for (const method of ["GET", "HEAD", "POST", "PUT", "PATCH", "DELETE", "OPTIONS"]) {
      for (const signature of [{}, { "X-Hub-Signature-256": sign("other") }] as Record<
        string,
        string
      >[]) {
        const answer = await ask(method, signature);
        const title = `${method} ${JSON.stringify(signature)} ${String(answer.status)}`;
        expect(answer.status, title).not.toBe(202);
        expect(hasSecurityHeaders(answer.headers) || answer.text === "", title).toBe(true);
      }
    }
    // Next.js answers it before `proxy.ts`, with an error that holds no data (architecture §8).
    for (const signature of [undefined, sign("other")]) {
      const headers = { ...(signature && { "X-Hub-Signature-256": signature }) };
      const { status, text } = await ask("TRACE", headers);
      expect([400, 405, 500]).toContain(status);
      expect(["", "Internal Server Error"]).toContain(text);
    }
    expect(await deliveriesOf()).toBe(before);
    const body = "{}";
    const accepted = await ask("POST", signed(body), body);
    expect(accepted.status).toBe(202);
    expect(hasSecurityHeaders(accepted.headers)).toBe(true);
    expect(accepted.headers["cache-control"]).toBe("private, no-store");
  });

  test("a foreign Host gets 421 there: from proxy.ts without the header, and from the route kit for a POST with it", async () => {
    const before = await deliveriesOf();
    const body = "{}";
    const { "X-Hub-Signature-256": signature, ...unsigned } = signed(body);
    const fromProxy = await ask("POST", { ...unsigned, Host: "evil.test" }, body);
    expect(fromProxy).toMatchObject({ status: 421, text: "" });
    const withIt = { ...unsigned, "X-Hub-Signature-256": signature, Host: "evil.test" };
    const fromKit = await ask("POST", withIt, body);
    expect(fromKit.status).toBe(421);
    expect(JSON.parse(fromKit.text)).toMatchObject({ code: "wrong_host" });
    expect([fromProxy, fromKit].every(({ headers }) => hasSecurityHeaders(headers))).toBe(true);
    expect(await deliveriesOf()).toBe(before);
  });
});
