import { eq, sql } from "drizzle-orm";
import { beforeEach, describe, expect, test, vi } from "vitest";
import {
  ago,
  DAY,
  expectNoTrace,
  HOUR,
  MINUTE,
  OWNER,
  SCHEDULED,
  SHARED,
  startSyncWorld,
  type SyncWorld,
} from "./support/app-sync";
import { startSyncRun } from "@/features/sync/application";
import { syncPeriodMs } from "@/features/sync/domain/slots";
import { syncErrorState } from "@/features/sync/domain/error-state";
import {
  deleteWithLock,
  InstanceLockTimeoutError,
  writeWithLock,
} from "@/platform/db/instance-lock";
import { apps, milestones, releases, repoDocuments } from "@/platform/db/schema";
import { GatewayError, type GithubGateway } from "@/platform/github/gateway";
import { TokenError } from "@/platform/github/tokens";
import { JobFailure, JOBS } from "@/platform/jobs";
import { metrics } from "@/platform/metrics";
import {
  backendOf,
  deleteEverything,
  tablesWithRows,
  track,
  waitBehind,
} from "@/tests/support/deletion-race";
import type { WorkerContext } from "@/worker/context";
import { tick } from "@/worker/handlers/tick";
import { LOCK, UNTIL } from "./support/jobs";
import { setupPostgres } from "./support/postgres";
import { present } from "./support/schema";

const postgres = setupPostgres();
let world: SyncWorld;
beforeEach(async () => {
  world = await startSyncWorld(postgres);
});

const REPOSITORY = "GET /repos/{owner}/{repo}";
const ISSUES = `${REPOSITORY}/issues`;
/** The last request of a sync after `fill()`: its one file. */
const LAST = `${REPOSITORY}/git/blobs/{file_sha}`;
const RECONCILE = JOBS.installationReconcile.queue;
const MARKER = "MARKER-private-text";

/** Fails every request with this error. */
const failing = (error: Error) => {
  const fail = () => Promise.reject(error);
  return { rest: fail, graphql: fail } as unknown as GithubGateway;
};
/** Fails with this error after the first answers, up to that of the repository. */
const failingLater = (error: Error) =>
  world.watched({
    asked: (name) => {
      if (name !== REPOSITORY) throw error;
    },
  });
const startRun = (kind: "refresh_app" | "import" = "refresh_app") =>
  writeWithLock(world.app, LOCK, (transaction) =>
    startSyncRun(transaction, { kind, appIds: [world.appIdOf()] }),
  );
const errorStateOf = async () => syncErrorState(await world.row(), [], new Date());
/** Minutes until the app is due. */
const wait = async () => ((await world.row()).nextSyncAt.getTime() - Date.now()) / MINUTE;

/** Everything that a sync could have stored is still empty. */
async function expectNothingStored(): Promise<void> {
  expect((await world.row()).lastSyncedAt).toBeNull();
  expect(await world.items()).toEqual([]);
  expect(await world.owner.select().from(repoDocuments)).toEqual([]);
  expect(await world.owner.select().from(releases)).toEqual([]);
  expect(await world.owner.select().from(milestones)).toEqual([]);
  expect(await world.validators()).toEqual({});
}
const fill = () =>
  world.content({
    items: [{ title: "Bug" }],
    releases: [{ tag: "v1", body: "Text" }],
    milestones: [{ title: "Beta" }],
    files: { "docs/product/prd.md": "# Product" },
    commits: 1,
  });

describe("the repository is not found", () => {
  test("a 404 of GET /repos/{owner}/{repo} stores access_revoked, and the app is in the sync error state at once", async () => {
    world.control.removeRepository({ id: world.repositoryOf() });
    await world.run();
    expect(await world.row()).toMatchObject({
      lastErrorCode: "access_revoked",
      consecutiveFailures: 1,
    });
    expect(await errorStateOf()).toEqual({ reason: "access_revoked" });
  });

  test("a repository with another ID: nothing that the sync read is stored, and installation-reconcile is queued", async () => {
    const { ownerLogin, name } = await world.row();
    world.control.updateRepository({ id: world.repositoryOf(), name: "moved" });
    const other = world.control.putRepository({ name, owner: ownerLogin });
    world.control.putContent({ repository: other.id, items: [{ title: MARKER }] });
    await world.run();
    await expectNothingStored();
    expect(await world.queued(RECONCILE)).toHaveLength(1);
    await expectNoTrace(world, MARKER);
  });

  test("a 404 of the repository does the same", async () => {
    world.control.removeRepository({ id: world.repositoryOf() });
    await world.run();
    await expectNothingStored();
    expect(await world.queued(RECONCILE)).toHaveLength(1);
  });

  test("another repository with the name of the app counts as a failure, and its code is not access_revoked", async () => {
    const { ownerLogin, name } = await world.row();
    world.control.updateRepository({ id: world.repositoryOf(), name: "moved" });
    world.control.putRepository({ name, owner: ownerLogin });
    await world.run();
    const failed = { lastErrorCode: "github_error", consecutiveFailures: 1 };
    expect(await world.row()).toMatchObject(failed);
    expect(await errorStateOf()).toBeNull();
  });

  test("a repository that GraphQL does not find any more is looked for too", async () => {
    fill();
    const gateway = world.interruptedAt(`${REPOSITORY}/releases`, () =>
      world.control.removeRepository({ id: world.repositoryOf() }),
    );
    await world.run(SCHEDULED, { gateway });
    await expectNothingStored();
    expect(await world.queued(RECONCILE)).toHaveLength(1);
    expect((await world.row()).lastErrorCode).toBe("github_error");
  });

  test.each([
    ["repository", 403],
    ["issue_list", 404],
  ])(
    "a 403 for the repository, or a 404 for something else in it, does so only after 3 failures in a row: %s, %i",
    async (kind, status) => {
      world.fail({ kind }, status);
      for (const expected of [null, null, { reason: "github_error" }]) {
        await world.run(SHARED);
        expect(await errorStateOf()).toEqual(expected);
      }
      expect((await world.row()).consecutiveFailures).toBe(3);
      expect(await world.queued(RECONCILE)).toEqual([]);
    },
  );

  test("a store that ends with name_taken queues installation-reconcile", async () => {
    world = await startSyncWorld(postgres, 2);
    fill();
    const { name } = await world.row(1);
    world.control.updateRepository({ id: world.repositoryOf(1), name: "other" });
    world.control.updateRepository({ id: world.repositoryOf(0), name });
    await startRun();
    await world.run(SHARED);
    await expectNothingStored();
    expect(await world.queued(RECONCILE)).toHaveLength(1);
    // Assumed, not decided: no failure of the app, which waits for its slot and not for the next tick.
    const kept = { consecutiveFailures: 0, lastErrorCode: null, lastAttemptAt: null };
    expect(await world.row()).toMatchObject(kept);
    expect(await wait()).toBeGreaterThan(0);
    // The owner's refresh would never end while the names clash.
    expect(await world.runItems()).toMatchObject([
      { run: "completed", status: "failed", errorCode: "github_error" },
    ]);
  });
});

describe("another repository gets the old name during the sync", () => {
  const ITEM = { title: "Bug", number: 1 };
  /** Renames the repository. The new owner of its name has a release, a milestone and an issue. */
  function swap(name: string): void {
    world.control.updateRepository({ id: world.repositoryOf(), name: "moved" });
    const { id } = world.control.putRepository({ name, owner: OWNER.login });
    world.control.putContent({
      ...{ repository: id, releases: [{ tag: "v9-other" }], milestones: [{ title: "Other" }] },
      items: [{ title: "Other" }],
    });
  }

  test.each([
    REPOSITORY,
    ISSUES,
    `${REPOSITORY}/releases`,
    "FirstSync",
    `${REPOSITORY}/milestones`,
  ])("the first sync stores nothing of it, after %s", async (after) => {
    fill();
    const { name } = await world.row();
    await world.run(SHARED, { gateway: world.interruptedAt(after, () => swap(name)) });
    expect((await world.row()).lastErrorCode).toBe("github_error");
    await expectNothingStored();
    expect(await world.queued(RECONCILE)).toHaveLength(1);
  });

  test.each<[when: string, after: string, before: () => void]>([
    ["nothing has changed until then", ISSUES, () => {}],
    [
      "there was a push",
      "DefaultBranch",
      () =>
        world.control.push({ repository: world.repositoryOf(), files: { "README.md": "# New" } }),
    ],
    [
      "an issue has changed",
      `${REPOSITORY}/releases`,
      () =>
        world.content({ items: [{ ...ITEM, title: "Bug 2", updatedAt: ago(0).toISOString() }] }),
    ],
    ["nothing was read by its name yet", REPOSITORY, () => {}],
  ])("nothing of it is stored if %s", async (_when, after, before) => {
    world.content({
      ...{ items: [ITEM], releases: [{ tag: "v1" }], milestones: [{ title: "Ours" }], commits: 1 },
    });
    await world.run();
    await world.makeDue();
    const { name, lastSyncedAt } = await world.row();
    before();

    await world.run(SCHEDULED, { gateway: world.interruptedAt(after, () => swap(name)) });

    const { owner } = world;
    expect((await owner.select().from(releases)).map(({ tag }) => tag)).toEqual(["v1"]);
    expect((await owner.select().from(milestones)).map(({ title }) => title)).toEqual(["Ours"]);
    expect((await world.items()).map(({ title }) => title)).toEqual(["Bug"]);
    expect(await world.row()).toMatchObject({
      ...{ lastSyncedAt, consecutiveFailures: 1, lastErrorCode: "github_error" },
    });
    expect(await world.queued(RECONCILE)).toHaveLength(1);
  });
});

test.each([
  ["has an item of the number", [{ title: "Other" }]],
  ["has none", []],
])(
  "an open item that is missing in the list is not gone if another repository has got the name and %s",
  async (_case, items) => {
    world.content({ items: [{ title: "Bug", number: 1 }] });
    await world.run();
    await world.makeDue({ lastFullSyncAt: ago(2 * DAY) });
    world.content({ items: [] });
    const { name } = await world.row();
    const gateway = world.interruptedAt("PullRequests", () => {
      world.control.updateRepository({ id: world.repositoryOf(), name: "moved" });
      const { id } = world.control.putRepository({ name, owner: OWNER.login });
      world.control.putContent({ repository: id, items });
    });
    await world.run(SCHEDULED, { gateway });
    expect(await world.items()).toMatchObject([{ title: "Bug", state: "open" }]);
    expect(await world.row()).toMatchObject({ lastErrorCode: "github_error" });
  },
);

describe("how an error ends the sync", () => {
  const LATER = new Date("2030-01-01T10:00:00Z");
  const DEFERRED = { status: "deferred", errorCode: null, expectedAt: LATER };
  const WAITING = { status: "waiting", errorCode: null };
  const REFUSED = { status: "failed", errorCode: "connection_error" };
  const failed = (code: string) => ({
    ...{ item: { status: "failed", errorCode: code }, code, isDue: false, failures: 1 },
  });
  const paused = (item: object) => ({ item, code: null, isDue: true, failures: 0 });
  const noToken = { item: REFUSED, code: "connection_error", isDue: false, failures: 0 };

  test.each([
    ["github_unavailable", {}, paused({ status: "failed", errorCode: "github_unavailable" })],
    ["rate_limited", { expectedAt: LATER }, paused({ ...DEFERRED, deferredReason: "rate_limit" })],
    ["rate_limited", {}, paused(WAITING)],
    // The owner hears that the trouble is on this side.
    ["not_tested", {}, paused({ status: "failed", errorCode: "internal_error" })],
    [
      "no_budget",
      { expectedAt: LATER },
      { ...paused({ ...DEFERRED, deferredReason: "budget" }), isDue: false },
    ],
    ["token_refused", { status: 401 }, noToken],
    ["timeout", {}, failed("timeout")],
    ["invalid_response", {}, failed("invalid_response")],
    ["invalid_request", {}, failed("internal_error")],
    ["server_error", { status: 502 }, failed("github_error")],
    ["network", {}, failed("github_error")],
    ["graphql_errors", {}, failed("github_error")],
  ] as const)(
    "github_unavailable, rate_limited and not_tested end the sync as paused, no_budget as no_room, every TokenError as no_token, token_refused as no_token too, and any other GatewayError as failed with its isAppFailure: %s %o",
    async (code, details, expected) => {
      fill();
      await startRun();
      await world.run(SHARED, { gateway: failingLater(new GatewayError(code, details)) });
      await expectNothingStored();
      const { lastErrorCode, consecutiveFailures } = await world.row();
      expect({ lastErrorCode, consecutiveFailures }).toEqual({
        ...{ lastErrorCode: expected.code, consecutiveFailures: expected.failures },
      });
      expect((await wait()) <= 0).toBe(expected.isDue);
      expect(await world.runItems()).toMatchObject([expected.item]);
    },
  );

  test.each([
    ...["not_connected", "excess_permissions", "wrong_permissions", "refused"],
    ...["invalid_answer", "connection_changed"],
  ] as const)("every TokenError ends the sync as no_token: %s", async (code) => {
    await world.setApp({ consecutiveFailures: 2 });
    await startRun();
    await world.run(SHARED, { gateway: failing(new TokenError(code)) });
    const kept = { consecutiveFailures: 2, lastErrorCode: "connection_error", lastAttemptAt: null };
    expect(await world.row()).toMatchObject(kept);
    expect(await wait()).toBeGreaterThan(0);
    expect(await world.runItems()).toMatchObject([REFUSED]);
  });

  test.each([
    ...["network", "timeout", "invalid_response", "invalid_request", "not_found"],
    ...["server_error", "refused"],
  ] as const)("an error with isAppFailure false counts no failure: %s", async (code) => {
    const before = await world.row();
    const error = new GatewayError(code, { isAppFailure: false });
    await startRun();
    await world.run(SHARED, { gateway: failing(error) });
    expect(await world.row()).toEqual(before);
    expect(await world.runItems()).toMatchObject([{ status: "failed" }]);
    expect(await world.events()).toMatchObject([{ event: "sync_failed" }]);
  });

  test("a lasting error reaches the error state after 3 syncs", async () => {
    world.fail({ kind: "repository" }, 502);
    for (const isError of [false, false, true]) {
      await Promise.all([world.run(SHARED), world.run(SCHEDULED)]);
      expect((await errorStateOf()) !== null).toBe(isError);
      await world.makeDue();
    }
  });

  test("a sync whose test of the breaker could not be made counts no failure", async () => {
    await world.setApp({ consecutiveFailures: 2 });
    await world.run(SCHEDULED, { gateway: failing(new GatewayError("not_tested")) });
    expect((await world.row()).consecutiveFailures).toBe(2);
  });

  test("a sync that ends with not_tested leaves the row of the app unchanged, and the app stays due", async () => {
    const before = await world.row();
    await world.run(SCHEDULED, { gateway: failingLater(new GatewayError("not_tested")) });
    expect(await world.row()).toEqual(before);
    expect(await wait()).toBeLessThanOrEqual(0);
  });

  test("an import whose test could not be made waits", async () => {
    await startRun("import");
    await world.run(SHARED, { gateway: failing(new GatewayError("not_tested")) });
    expect(await world.runItems()).toMatchObject([{ run: "running", ...WAITING }]);
  });

  test("a sync ended by a pause leaves the row of the app unchanged", async () => {
    const before = await world.row();
    // GitHub answers the second request of the sync with its limit.
    world.control.addFault({
      match: { kind: "issue_list" },
      effect: { type: "answer", status: 429, headers: { "retry-after": "600" } },
    });
    await startRun("import");
    await world.run(SHARED);
    expect(await world.row()).toEqual(before);
    expect(await world.runItems()).toMatchObject([
      { run: "running", status: "deferred", deferredReason: "rate_limit" },
    ]);
  });

  test("an import waits for the end of an outage, and a scheduled sync is over", async () => {
    const gateway = failing(new GatewayError("github_unavailable"));
    await startRun("import");
    await world.run(SHARED, { gateway });
    await world.run(SCHEDULED, { gateway });
    expect(await world.runItems()).toMatchObject([
      { trigger: "scheduled", run: "stopped", status: "waiting" },
      { trigger: "import", run: "running", status: "waiting" },
    ]);
  });

  test("a sync without room in the budget sends nothing and waits for its slot", async () => {
    await world.useAll();
    await startRun();
    await world.run(SHARED);
    expect(world.requests()).toEqual([]);
    expect(await world.row()).toMatchObject({ lastAttemptAt: null, consecutiveFailures: 0 });
    expect(await wait()).toBeGreaterThan(0);
    const [item] = await world.runItems();
    expect(item).toMatchObject({ status: "deferred", deferredReason: "budget" });
    expect(present(item?.expectedAt).getTime()).toBeGreaterThan(Date.now());
  });
});

describe("the connection", () => {
  test("a sync without a token because of too many permissions counts no failure", async () => {
    await world.setStatus("excess_permissions");
    await world.run();
    expect(world.requests()).toEqual([]);
    expect(await world.row()).toMatchObject({
      ...{ consecutiveFailures: 0, lastErrorCode: "connection_error" },
    });
  });

  test("a sync that is running when the status becomes excess_permissions stores nothing and counts no failure", async () => {
    fill();
    // Nothing more is asked after this answer, so only the check in the store can notice it.
    const gateway = world.interruptedAt(LAST, () => world.setStatus("excess_permissions"));
    await world.run(SCHEDULED, { gateway });
    await expectNothingStored();
    expect((await world.row()).consecutiveFailures).toBe(0);
    expect(await world.queued(JOBS.appEnrich.queue)).toEqual([]);
  });

  test("a token that is refused with wrong_permissions ends the sync: nothing that it read is stored, its error code is connection_error, and the failure count of the app stays", async () => {
    fill();
    await world.setApp({ consecutiveFailures: 1 });
    const gateway = world.interruptedAt(ISSUES, async () => {
      const permissions = { metadata: "read", contents: "write" };
      const expiresAt = new Date(world.now() + HOUR).toISOString();
      const body = { token: "ghs_wrong", expires_at: expiresAt, permissions };
      world.control.addFault({
        match: { kind: "token" },
        effect: { type: "answer", status: 201, body },
      });
      await world.connection.tokens.drop();
    });
    await world.run(SCHEDULED, { gateway });
    await expectNothingStored();
    const kept = { consecutiveFailures: 1, lastErrorCode: "connection_error" };
    expect(await world.row()).toMatchObject(kept);
  });

  test("a 401 to a request of the sync ends it as no_token: nothing is stored, and no failure counts", async () => {
    fill();
    world.fail({ kind: "issue_list" }, 401);
    await world.run();
    await expectNothingStored();
    const kept = { consecutiveFailures: 0, lastErrorCode: "connection_error" };
    expect(await world.row()).toMatchObject(kept);
    expect(await wait()).toBeGreaterThan(0);
  });
});

describe("what is told about a sync", () => {
  test("a first sync whose query is too heavy is no failure for the owner", async () => {
    fill();
    await startRun("import");
    const errors = [{ type: "RESOURCE_LIMITS_EXCEEDED", message: MARKER }];
    world.control.addFault({
      match: { kind: "graphql" },
      effect: { type: "answer", status: 200, body: { data: null, errors } },
      times: 1,
    });
    await world.run(SHARED);
    expect(world.requests()).toEqual([
      ...["repository", "issue_list", "release_list", "FirstSync"],
      ...["DefaultBranch", "Issues", "PullRequests", "milestone_list", "Repository", "blob"],
    ]);
    expect(await world.items()).toMatchObject([{ title: "Bug" }]);
    expect(await world.row()).toMatchObject({ consecutiveFailures: 0, lastErrorCode: null });
    expect(await world.runItems()).toMatchObject([{ trigger: "import", status: "succeeded" }]);
    const events = (await world.events()).map(({ event }) => event);
    expect(events).toContain("sync_completed");
    expect(events).not.toContain("sync_failed");
    await expectNoTrace(world, MARKER);
  });

  test("a stored sync gives sync_completed and a failed one sync_failed, with trigger and duration", async () => {
    const appId = world.appIdOf();
    const duration = { duration_ms: expect.any(Number) as number };
    await world.run();
    world.fail({ kind: "repository" }, 403);
    await startRun();
    await world.run(SHARED);
    expect(await world.events()).toEqual([
      { event: "sync_completed", appId, fields: { trigger: "scheduled", ...duration } },
      {
        ...{ event: "sync_failed", appId },
        fields: { trigger: "manual", ...duration, reason: "github_error" },
      },
    ]);
  });

  test("sync_failed holds a fixed code only", async () => {
    const body = { message: MARKER };
    world.control.addFault({
      match: { kind: "issue_list" },
      effect: { type: "answer", status: 403, body },
    });
    world.content({ items: [{ title: MARKER }] });
    await world.run();
    expect(await world.events()).toMatchObject([{ fields: { reason: "github_error" } }]);
    await expectNoTrace(world, MARKER);
  });

  test("a sync that ended by a pause, or for want of room, is neither", async () => {
    for (const code of ["not_tested", "github_unavailable", "no_budget"] as const) {
      await startRun();
      await world.run(SHARED, { gateway: failing(new GatewayError(code)) });
    }
    expect(await world.events()).toEqual([]);
  });

  test("a failure whose result is discarded, because a newer sync has stored, is not told", async () => {
    fill();
    const failures = async () => {
      const text = await metrics.registry.metrics();
      return text.split("\n").filter((line) => line.startsWith("sync_failures_total"));
    };
    const before = await failures();
    const gateway = world.watched({
      answered: async (name, answer) => {
        if (name !== ISSUES) return answer;
        await world.run(SCHEDULED);
        throw new GatewayError("server_error", { status: 502 });
      },
    });
    await startRun();
    await world.run(SHARED, { gateway });
    expect(await world.row()).toMatchObject({ consecutiveFailures: 0, lastErrorCode: null });
    const events = (await world.events()).map(({ event }) => event);
    expect(events).toContain("sync_completed");
    expect(events).not.toContain("sync_failed");
    expect(await failures()).toEqual(before);
  });

  test("duration and failures reach the metrics", async () => {
    /** Of one trigger: the number of syncs, their seconds, and the failures. */
    const measured = async (trigger: string) => {
      const text = await metrics.registry.metrics();
      const names = ["sync_duration_seconds_count", "sync_duration_seconds_sum"];
      return [...names, "sync_failures_total"].map((name) => {
        const line = text
          .split("\n")
          .find((one) => one.startsWith(`${name}{trigger="${trigger}"}`));
        return Number(line?.split(" ")[1] ?? 0);
      }) as [number, number, number];
    };
    const before = await Promise.all(["scheduled", "webhook"].map(measured));
    world.control.addFault({ match: { kind: "repository" }, effect: { type: "delay", ms: 300 } });
    await world.run();
    world.control.clearFaults();
    world.fail({ kind: "repository" }, 403);
    await world.run(SHARED);
    await world.run(SHARED, { gateway: failing(new GatewayError("not_tested")) });
    const after = await Promise.all(["scheduled", "webhook"].map(measured));
    const [scheduled, webhook] = after.map((values, row) =>
      values.map((value, column) => value - present(before[row]?.[column])),
    );
    expect(scheduled).toEqual([1, expect.any(Number), 0]);
    expect(webhook).toEqual([1, expect.any(Number), 1]);
    expect(scheduled?.[1]).toBeGreaterThanOrEqual(0.3);
    expect(scheduled?.[1]).toBeLessThan(20);
  });

  test("a database error in the store leaves no parameter of the statement in the log", async () => {
    world.content({ milestones: [{ title: MARKER }] });
    await world.owner.execute(sql`alter table milestones add check (title is null)`);
    await startRun();
    await world.run(SHARED);
    await expectNoTrace(world, MARKER);
    expect(world.logged.join()).toContain("a sync failed");
    const failed = { lastErrorCode: "internal_error", consecutiveFailures: 1, lastSyncedAt: null };
    expect(await world.row()).toMatchObject(failed);
    expect(await world.runItems()).toMatchObject([
      { status: "failed", errorCode: "internal_error" },
    ]);
  });

  test("the items of the runs end also if the result cannot be stored", async () => {
    await world.owner.execute(sql`alter table apps add check (consecutive_failures = 0)`);
    world.fail({ kind: "repository" }, 403);
    await startRun();
    await world.run(SHARED).catch(() => {});
    expect(await world.runItems()).toMatchObject([{ run: "completed", status: "failed" }]);
    expect(await wait()).toBeLessThanOrEqual(0);
  });
});

describe("while a sync runs", () => {
  test("a sync that ends after a deletion queues no job", async () => {
    fill();
    const gateway = world.interruptedAt(LAST, () => deleteWithLock(world.app, deleteEverything));
    await startRun();
    await world.run(SHARED, { gateway });
    expect(await tablesWithRows(world.owner)).toEqual([]);
  });

  test("a sync that fails after a deletion leaves nothing", async () => {
    const gateway = world.interruptedAt(REPOSITORY, async () => {
      await deleteWithLock(world.app, deleteEverything);
      throw new GatewayError("not_found", { status: 404 });
    });
    await world.run(SCHEDULED, { gateway });
    expect(await tablesWithRows(world.owner)).toEqual([]);
  });

  test("a result that the store discards, or that ends with name_taken, writes no documents", async () => {
    fill();
    const hide = { visibility: "hidden", hiddenAt: new Date() } as const;
    const gateway = world.interruptedAt(LAST, () => world.setApp(hide));
    await startRun();
    await world.run(SHARED, { gateway });
    await expectNothingStored();
    expect(await world.row()).toMatchObject({ lastAttemptAt: null, consecutiveFailures: 0 });
    expect(await world.events()).toEqual([]);
    expect(await world.queued(JOBS.appEnrich.queue)).toEqual([]);
  });

  test("an app that is purged before the first request is not asked for", async () => {
    const { settled } = await world.owner.transaction(async (purge) => {
      await purge.delete(apps).where(eq(apps.id, world.appIdOf()));
      const running = track(world.run(SHARED));
      await waitBehind(world.owner, await backendOf(purge), running, "wait for the purge");
      return running;
    });
    expect(await settled).toMatchObject({ status: "fulfilled" });
    expect(world.requests()).toEqual([]);
    expect(await world.runItems()).toEqual([]);
  });

  test("a sync that could not write because a deletion took too long counts nothing", async () => {
    const before = await world.row();
    await startRun();
    await world.run(SHARED, { gateway: failing(new InstanceLockTimeoutError()) });
    expect(await world.row()).toEqual(before);
    expect(await world.runItems()).toMatchObject([{ run: "running", status: "waiting" }]);
    expect(world.logged).toHaveLength(1);
  });

  test("an app that is purged meanwhile leaves nothing, and its run ends", async () => {
    fill();
    const gateway = world.interruptedAt(LAST, () =>
      world.owner.delete(apps).where(eq(apps.id, world.appIdOf())),
    );
    await startRun();
    await world.run(SHARED, { gateway });
    expect(await world.runItems()).toEqual([]);
    expect(await world.events()).toEqual([]);
    expect(await world.queued(JOBS.appEnrich.queue)).toEqual([]);
  });

  test("a sync that a later one has overtaken stores nothing, and its item is done", async () => {
    fill();
    const gateway = world.interruptedAt(LAST, async () => {
      world.content({ items: [{ title: "Newer", number: 1 }] });
      await world.run(SCHEDULED);
    });
    await startRun();
    await world.run(SHARED, { gateway });
    expect(await world.items()).toMatchObject([{ title: "Newer" }]);
    expect(await world.events()).toMatchObject([{ fields: { trigger: "scheduled" } }]);
    expect(await world.runItems()).toMatchObject([
      { trigger: "scheduled", run: "completed", status: "succeeded" },
      { trigger: "manual", run: "completed", status: "succeeded" },
    ]);
  });

  test("two syncs of one app at the same time store one state", async () => {
    fill();
    await startRun();
    await Promise.all([world.run(SHARED), world.run(SCHEDULED)]);
    expect(await world.items()).toHaveLength(1);
    expect(await world.row()).toMatchObject({ consecutiveFailures: 0, lastErrorCode: null });
    const ended = (await world.runItems()).map(({ run, status }) => `${run} ${status}`);
    expect(ended).toEqual(["completed succeeded", "completed succeeded"]);
  });

  test("a worker that stops in the middle stores nothing, counts nothing, and leaves the owner's item to the tick", async () => {
    fill();
    const before = await world.row();
    const stop = new AbortController();
    const reason = new Error("The worker stops");
    const gateway = world.interruptedAt(LAST, () => stop.abort(reason));
    await startRun();
    await expect(world.run(SHARED, { gateway, signal: stop.signal })).rejects.toBe(reason);
    await expectNothingStored();
    expect(await world.row()).toEqual(before);
    expect(await world.events()).toEqual([]);
    expect(await world.runItems()).toMatchObject([{ run: "running", status: "waiting" }]);
  });

  test("a sync that reaches its deadline is a failure of the app with the code timeout, and its item ends", async () => {
    fill();
    const deadline = new AbortController();
    const gateway = world.interruptedAt(ISSUES, () => deadline.abort(new JobFailure("timeout")));
    await startRun();
    await expect(world.run(SHARED, { gateway, signal: deadline.signal })).rejects.toThrow();
    await expectNothingStored();
    expect(await world.row()).toMatchObject({ consecutiveFailures: 1, lastErrorCode: "timeout" });
    expect(await world.runItems()).toMatchObject([
      { run: "completed", status: "failed", errorCode: "timeout" },
    ]);
  });
});

describe("with the real queues", () => {
  test("a failed sync stores its result through the real handler, and the next tick after 1 minute queues the app again", async () => {
    const [handler] = world.handlers.filter(({ job }) => job.queue === SCHEDULED);
    const appId = world.appIdOf();
    // The slot is far away, because the app would not wait longer than until then.
    const period = syncPeriodMs(15);
    await world.setApp({ syncSlot: ((Date.now() + 6 * MINUTE) % period) / period });
    world.fail({ kind: "repository" }, 403);
    await world.jobs.work(present(handler));
    await writeWithLock(world.app, LOCK, (transaction) =>
      world.jobs.send(transaction, JOBS.appSyncScheduled, { appId }),
    );
    await vi.waitFor(async () => {
      expect((await world.queued(SCHEDULED)).map(({ state }) => state)).toEqual(["completed"]);
    }, UNTIL);
    expect(await world.row()).toMatchObject({
      ...{ consecutiveFailures: 1, lastErrorCode: "github_error" },
    });
    const minutes = await wait();
    expect(minutes).toBeGreaterThan(0.5);
    expect(minutes).toBeLessThanOrEqual(1);

    const ticks = { finished: () => {} };
    const nextTick = tick({ ...world.context, ticks } as unknown as WorkerContext);
    const { signal } = new AbortController();
    const runTick = () => nextTick.run(null, { jobId: "tick", signal, write: writeWithLock });
    await runTick();
    expect(await world.queued(SHARED)).toEqual([]);
    // The minute passes.
    const { nextSyncAt } = await world.row();
    await world.setApp({ nextSyncAt: new Date(nextSyncAt.getTime() - MINUTE) });
    await runTick();
    expect(await world.queued(SHARED)).toMatchObject([{ data: { appId }, state: "created" }]);
  });

  test("one broken repository does not delay others", async () => {
    world = await startSyncWorld(postgres, 5);
    world.fail({ kind: "repository", repository: world.repositoryOf(0) }, 500);
    for (const handler of world.handlers) await world.jobs.work(handler);
    const started = ago(0);
    await writeWithLock(world.app, LOCK, async (transaction) => {
      const appIds = world.apps.map(({ id }) => id).toSorted();
      for (const appId of appIds) {
        await world.jobs.send(transaction, JOBS.appSyncScheduled, { appId });
      }
    });
    await vi.waitFor(async () => {
      const rows = await Promise.all([1, 2, 3, 4].map(world.row));
      const synced = rows.map(({ lastSyncedAt }) => present(lastSyncedAt) >= started);
      expect(synced).toEqual([true, true, true, true]);
    }, UNTIL);
    await vi.waitFor(async () => {
      expect(await world.row(0)).toMatchObject({ consecutiveFailures: 1, lastSyncedAt: null });
    }, UNTIL);
  });
});
