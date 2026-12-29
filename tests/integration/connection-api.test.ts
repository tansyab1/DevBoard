import { eq, sql } from "drizzle-orm";
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import * as checksRoute from "@/app/api/v1/github-connection/checks/route";
import * as connectionRoute from "@/app/api/v1/github-connection/route";
import * as setupRoute from "@/app/github/setup/route";
import type * as RequireOwnerModule from "@/features/auth/application/require-owner";
import { sessionCookie } from "@/features/auth/domain/session";
import { createSession } from "@/features/auth/infrastructure/sessions";
import type * as DatabaseModule from "@/platform/db";
import type { Database } from "@/platform/db";
import { deleteWithLock, signInWithLock } from "@/platform/db/instance-lock";
import {
  githubConnection,
  grantedRepositories,
  ownerProfile,
  sessions,
} from "@/platform/db/schema";
import { GatewayError } from "@/platform/github/gateway";
import { READ_PERMISSIONS, TokenError } from "@/platform/github/tokens";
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
import { INSTALLATION_ID, VISITOR } from "@/tools/fake-github/app";
import { SCHEDULED } from "./support/app-sync";
import { jobRows } from "./support/jobs";
import { setupPostgres } from "./support/postgres";
import {
  allow,
  altered,
  connection,
  failing,
  grant,
  ids,
  reconcile,
  SEARCH,
  setConnection,
  setUp,
  world,
} from "./support/reconcile";
import { present } from "./support/schema";
import { APP_URL, captureLog, newClient, OWNER, stubWebSettings } from "./support/web";

const { getWebDatabase, afterCheck } = vi.hoisted(() => ({
  getWebDatabase: vi.fn<() => Database>(),
  afterCheck: vi.fn(async () => {}),
}));
vi.mock("@/platform/db", async (importOriginal) => ({
  ...(await importOriginal<typeof DatabaseModule>()),
  getWebDatabase,
}));
// Lets something happen between a check of the session and the write.
vi.mock("@/features/auth/application/require-owner", async (importOriginal) => {
  const original = await importOriginal<typeof RequireOwnerModule>();
  return {
    ...original,
    requireOwner: (...given: Parameters<typeof original.requireOwner>) =>
      original.requireOwner(...given).then(afterCheck),
  };
});

const CONNECTION = "/api/v1/github-connection";
const CHECKS = "/api/v1/github-connection/checks";
const SETUP = "/github/setup";
const ONBOARDING = "/onboarding?step=connect";
const REGISTRATION = "https://github.com/settings/apps/devboard-test";
const STRANGER_ID = 987_654;

const postgres = setupPostgres();
let cookie: string;
let lines: Record<string, unknown>[];

beforeEach(async () => {
  stubWebSettings();
  lines = captureLog();
  afterCheck.mockReset();
  await setUp(postgres);
  getWebDatabase.mockReturnValue(world.app);
  const token = await signInWithLock(world.app, (tx) => createSession(tx, OWNER));
  cookie = present(sessionCookie(token, APP_URL).split(";")[0]);
});
afterEach(async () => {
  await (await webJobs(world.app)).stop({ timeoutMs: 1_000 });
});

const context = { params: Promise.resolve({}) };
type Headers = Record<string, string>;
const headers = (sent: Headers = {}): Headers => ({
  ...{ "Sec-Fetch-Site": "same-origin", Cookie: cookie },
  ...newClient(),
  ...sent,
});
const request = (path: string, method: string, sent: Headers) =>
  new Request(new URL(path, APP_URL), { method, headers: sent });
const get = (sent = headers()) => connectionRoute.GET(request(CONNECTION, "GET", sent), context);
const check = (sent = headers()) => checksRoute.POST(request(CHECKS, "POST", sent), context);
/** As GitHub sends the browser back: a page to open, from another site. */
const back = (query = "", sent: Headers = {}) => {
  const page = { "Sec-Fetch-Mode": "navigate", "Sec-Fetch-Dest": "document" };
  const all = headers({ "Sec-Fetch-Site": "cross-site", ...page, ...sent });
  return setupRoute.GET(request(`${SETUP}${query}`, "GET", all), context);
};
async function read(answer: Response, method: "GET" | "POST" = "GET") {
  const [path, status] = method === "GET" ? [CONNECTION, 200] : [CHECKS, 202];
  await expectContractResponse(answer, { method, path, status });
  const { data, meta } = (await answer.json()) as { data: object; meta: { serverTime: string } };
  expect(Math.abs(Date.parse(meta.serverTime) - Date.now())).toBeLessThan(60_000);
  return data;
}
const shown = async () => read(await get());
const refused = (answer: Response, status: number) =>
  expectContractResponse(answer, { method: "POST", path: CHECKS, status });
async function expectRedirect(answer: Response, location: string) {
  await expectContractResponse(answer, { method: "GET", path: SETUP, status: 303 });
  expect(answer.headers.get("location")).toBe(location);
  expect(answer.headers.get("cache-control")).toBe("private, no-store");
  expect(answer.headers.get("set-cookie")).toBeNull();
}
const jobs = () => jobRows(world.owner, JOBS.installationReconcile.queue);
const stored = () => world.owner.select().from(githubConnection);
const disconnect = () => world.owner.delete(githubConnection);

const permissions = Object.entries(READ_PERMISSIONS).map(([name, level]) => ({ name, level }));
const connected = {
  ...{ status: "connected", repositorySelection: "all", grantedCount: 3, permissions },
  installUrl: "https://github.com/apps/devboard-test/installations/new",
  manageUrl: `https://github.com/settings/installations/${INSTALLATION_ID}`,
  lastSyncError: null,
};
const nothing = {
  ...{ status: "not_installed", repositorySelection: null, grantedCount: 0 },
  ...{ permissions: [], installUrl: connected.installUrl, manageUrl: null, lastSyncError: null },
};

describe("the connection", () => {
  test("shows what the last check has found", async () => {
    await reconcile();
    expect(await shown()).toEqual(connected);
  });

  test("without a row it is not installed", async () => {
    await disconnect();
    expect(await shown()).toEqual(nothing);
  });

  test("missing, suspended and too many permissions are reported", async () => {
    await reconcile();
    world.control.updateInstallation({ id: INSTALLATION_ID, suspended: true });
    await reconcile();
    expect(await shown()).toEqual({ ...connected, status: "suspended" });

    allow({ ...READ_PERMISSIONS, contents: "write", administration: "read" });
    await reconcile();
    expect(await shown()).toMatchObject({
      status: "excess_permissions",
      // The contract knows only the four names and the level "read". The status tells the rest.
      permissions: permissions.filter(({ name }) => name !== "contents"),
    });

    world.control.removeInstallation({ id: INSTALLATION_ID });
    await reconcile();
    expect(await shown()).toEqual(nothing);
  });

  test("the link for too many permissions leads to the registration of the App", async () => {
    await reconcile();
    await setConnection({ status: "excess_permissions" });
    expect(await shown()).toMatchObject({ manageUrl: REGISTRATION });
  });

  test("while it is checked, the installation that was found before can be managed", async () => {
    await reconcile();
    await setConnection({ status: "checking" });
    expect(await shown()).toEqual({ ...connected, status: "checking" });
  });

  test("the selection and the number of repositories are those that GitHub granted", async () => {
    grant(ids.slice(1));
    await reconcile();
    await world.owner
      .delete(grantedRepositories)
      .where(eq(grantedRepositories.githubRepoId, present(ids[1])));
    expect(await shown()).toMatchObject({ repositorySelection: "selected", grantedCount: 1 });
  });
});

describe("the error of the last sync", () => {
  /** A sync whose token has other permissions than the four. */
  const refusedSync = (index = 0) =>
    world.run(SCHEDULED, {
      index,
      gateway: world.watched({
        asked: () => {
          throw new TokenError("wrong_permissions");
        },
      }),
    });
  const error = { lastSyncError: "connection_error", manageUrl: REGISTRATION };

  test("the connection names the error connection_error of the last sync, and no error after a sync that succeeded; its status does not change", async () => {
    await reconcile();
    await refusedSync();
    expect(await shown()).toEqual({ ...connected, ...error });
    // Any app will do: all of them get the same token.
    await world.run(SCHEDULED, { index: 1 });
    expect(await shown()).toEqual(connected);
    expect((await world.row()).lastErrorCode).toBe("connection_error");
    await refusedSync(2);
    expect(await shown()).toEqual({ ...connected, ...error });
  });

  const INSTALLATION = connected.manageUrl;
  test.each([
    ["connected", INSTALLATION, REGISTRATION],
    // Only the page of the installation ends a suspension, and syncs go on failing while it lasts.
    ["suspended", INSTALLATION, INSTALLATION],
    ["checking", INSTALLATION, INSTALLATION],
    ["excess_permissions", REGISTRATION, REGISTRATION],
  ] as const)(
    "the status %s leads to the page that helps, without and with the error",
    async (status, without, withError) => {
      await reconcile();
      await setConnection({ status });
      expect(await shown()).toEqual({ ...connected, status, manageUrl: without });

      await setConnection({ status: "connected" });
      await refusedSync();
      await setConnection({ status });
      expect(await shown()).toEqual({ ...connected, ...error, status, manageUrl: withError });
    },
  );

  test("where no installation is, there is none to manage, without and with the error", async () => {
    const { lastSyncError } = error;
    await reconcile();
    await refusedSync();
    world.control.removeInstallation({ id: INSTALLATION_ID });
    await reconcile();
    expect(await shown()).toEqual({ ...nothing, lastSyncError });
    await check();
    expect(await shown()).toEqual({ ...nothing, lastSyncError, status: "checking" });
  });

  test("another failure neither shows nor ends it", async () => {
    await reconcile();
    const outage = world.watched({
      asked: () => {
        throw new GatewayError("invalid_response");
      },
    });
    await world.run(SCHEDULED, { index: 1, gateway: outage });
    expect(await world.events()).toMatchObject([{ event: "sync_failed" }]);
    expect(await shown()).toEqual(connected);
    await refusedSync();
    await world.makeDue({}, 1);
    await world.run(SCHEDULED, { index: 1, gateway: outage });
    expect(await shown()).toMatchObject(error);
  });

  test("is found within 500 ms among 200,000 events", async () => {
    await world.owner.execute(sql`
      insert into usage_events (event, occurred_at, fields)
      select case when n % 50 = 0 then 'sync_failed' else 'sync_completed' end,
        now() - n * interval '10 seconds', '{"reason": "connection_error"}'
      from generate_series(1, 200000) n`);
    await world.owner.execute(sql`analyze usage_events`);
    const startedAt = performance.now();
    expect(await shown()).toMatchObject({ lastSyncError: null });
    expect(performance.now() - startedAt).toBeLessThan(500);
  });
});

describe("Check again", () => {
  test("queues the check and shows it, also if nothing was ever stored", async () => {
    await disconnect();
    expect(await read(await check(), "POST")).toEqual({ ...nothing, status: "checking" });
    expect(await shown()).toMatchObject({ status: "checking" });
    expect(await jobs()).toMatchObject([{ state: "created" }]);

    await setConnection({ status: "not_installed" });
    expect(await read(await check(), "POST")).toMatchObject({ status: "checking" });
    // One that waits is enough.
    expect(await jobs()).toHaveLength(1);
  });

  test.each(["excess_permissions", "connected", "suspended", "checking"] as const)(
    "Check again while the status is %s does not change the status",
    async (status) => {
      await reconcile();
      await setConnection({ status });
      const before = await stored();
      expect(await read(await check(), "POST")).toMatchObject({ status });
      expect(await stored()).toEqual(before);
      expect(await jobs()).toHaveLength(1);
    },
  );

  test("a check that fails goes on checking, and one that finds nothing ends with not_installed", async () => {
    await disconnect();
    await check();
    await reconcile(failing(SEARCH, new GatewayError("server_error")));
    expect(await shown()).toMatchObject({ status: "checking" });
    world.control.removeInstallation({ id: INSTALLATION_ID });
    await reconcile();
    expect(await shown()).toEqual(nothing);
  });

  test("a result that is stored meanwhile is not overwritten", async () => {
    await setConnection({ status: "not_installed" });
    await webJobs(world.app);
    const checking = await world.app.transaction(async (tx) => {
      await tx.update(githubConnection).set({ status: "connected" });
      const running = track(check());
      await waitBehind(world.owner, await backendOf(tx), running, "wait for the reconcile");
      return running;
    });
    const end = await checking.settled;
    const answer = present(end.status === "fulfilled" ? end.value : null);
    expect(await read(answer, "POST")).toMatchObject({ status: "connected" });
  });

  test("a job that cannot be queued leaves the status as it was", async () => {
    await setConnection({ status: "not_installed" });
    const queue = await webJobs(world.app);
    vi.spyOn(queue, "send").mockRejectedValueOnce(new Error("marker"));
    await refused(await check(), 500);
    expect((await connection()).status).toBe("not_installed");
  });
});

describe("the return from GitHub", () => {
  test("starts a check and goes to the step Connect, and the installation is found", async () => {
    await disconnect();
    await expectRedirect(await back(), ONBOARDING);
    expect(await shown()).toMatchObject({ status: "checking" });
    expect(await jobs()).toMatchObject([{ state: "created" }]);

    await reconcile();
    expect(await shown()).toEqual(connected);
    expect(await world.events()).toMatchObject([{ event: "github_connected" }]);
  });

  test("a foreign installation_id is ignored", async () => {
    await disconnect();
    const query = `?installation_id=${STRANGER_ID}&setup_action=install&state=marker-state`;
    await expectRedirect(await back(query), ONBOARDING);
    expect(await stored()).toMatchObject([
      { status: "checking", installationId: null, accountId: null },
    ]);
    await reconcile();
    expect(await shown()).toEqual(connected);

    const log = JSON.stringify([lines, world.logged]);
    const { rows } = await world.owner.execute(sql`select * from pgboss.job`);
    const kept = JSON.stringify([await stored(), rows]);
    for (const text of [String(STRANGER_ID), "marker-state"]) {
      expect(log + kept).not.toContain(text);
    }
    expect(log).not.toContain(`"${INSTALLATION_ID}"`);
    expect(log).not.toContain("demo-owner");
  });

  test("an installation of another account is refused", async () => {
    await disconnect();
    await back(`?installation_id=${INSTALLATION_ID}&setup_action=install`);
    const ofVisitor = altered(SEARCH, (body: object[]) =>
      body.map((one) => ({ ...one, account: { id: VISITOR.id, login: VISITOR.login } })),
    );
    await reconcile(ofVisitor);
    expect(await shown()).toEqual(nothing);
    expect(await world.events()).toEqual([]);
  });

  test.each([
    ["a missing state", "?installation_id=1&setup_action=install"],
    ["a request that waits for an approval", "?setup_action=request"],
    ["values that are none", "?installation_id=%00&installation_id=x&setup_action=&state=%FF"],
    [
      "an address to go to",
      "?state=https://evil.test&redirect=//evil.test&next=//evil.test&step=x",
    ],
  ])("goes to the same place with %s", async (_name, query) => {
    await expectRedirect(await back(query), ONBOARDING);
  });

  test("opened twice, it starts one check, and a connection stays", async () => {
    await reconcile();
    const before = await stored();
    for (const time of ["first", "second"])
      await expectRedirect(await back(`?${time}`), ONBOARDING);
    expect(await jobs()).toHaveLength(1);
    expect(await stored()).toEqual(before);
  });

  test("/github/setup without a session gives 303 to /sign-in", async () => {
    await disconnect();
    const unknown = `${present(cookie.split("=")[0])}=${"A".repeat(43)}`;
    for (const Cookie of ["", unknown]) {
      await expectRedirect(
        await back("?installation_id=1&next=//evil.test", { Cookie }),
        "/sign-in",
      );
    }
    expect(await stored()).toEqual([]);
    expect(await jobs()).toEqual([]);
    expect(lines.at(-1)).toMatchObject({ level: "info", route: SETUP, status: 303 });
  });

  test("so does a session that has ended, and one of another account", async () => {
    // `OWNER_GITHUB_ID` is another one now, or the profile is.
    await world.owner.update(ownerProfile).set({ githubUserId: VISITOR.id });
    await expectRedirect(await back(), "/sign-in");
    await world.owner.delete(sessions);
    await expectRedirect(await back(), "/sign-in");
    expect(await jobs()).toEqual([]);
  });

  test("an image, a frame or a prefetch starts no check", async () => {
    const requests: Headers[] = [
      { "Sec-Fetch-Mode": "no-cors", "Sec-Fetch-Dest": "image" },
      { "Sec-Fetch-Dest": "iframe" },
      { "Sec-Purpose": "prefetch" },
    ];
    for (const sent of requests) await expectRedirect(await back("", sent), "/sign-in");
    expect(await jobs()).toEqual([]);
  });
});

describe("at the same time as a deletion of all data", () => {
  beforeEach(async () => {
    await disconnect();
    await webJobs(world.app);
  });
  const both = [
    ["Check again", () => check(), 401],
    ["the return from GitHub", () => back(), 303],
  ] as const;

  test.each(both)(
    "a connection that waits for a deletion is not stored: %s",
    async (_name, act, status) => {
      const race = await deletionFirst(world.database, act);
      const answer = present(race.writer.status === "fulfilled" ? race.writer.value : null);
      if (status === 303) await expectRedirect(answer, "/sign-in");
      else await refused(answer, status);
      expect(race.tablesWithRows).toEqual([]);
    },
  );

  test.each(both)(
    "a deletion that waits for the connection leaves nothing: %s",
    async (_n, act) => {
      const race = await writerFirst(world.database, githubConnection, act);
      expect(race.writer.status).toBe("fulfilled");
      expect(race.tablesWithRows).toEqual([]);
    },
  );

  test.each([
    ["before the start of the request is stored", 1],
    ["after it", 2],
  ])(
    "a deletion after a check of the session, and a new start: nothing is written, %s",
    async (_name, number) => {
      let checks = 0;
      afterCheck.mockImplementation(async () => {
        if (++checks !== number) return;
        await deleteWithLock(world.app, async (tx) => {
          await deleteEverything(tx);
          await tx.execute(sql`update instance_state set status = 'onboarding'`);
        });
      });
      await refused(await check(), 401);
      expect(checks).toBe(number);
      expect(await stored()).toEqual([]);
      expect(await jobs()).toEqual([]);
    },
  );
});

test("nobody but the owner sees or starts anything", async () => {
  await expectContractResponse(await get(headers({ Cookie: "" })), {
    ...{ method: "GET", path: CONNECTION, status: 401 },
  });
  await refused(await check(headers({ Cookie: "" })), 401);
  await refused(await check(headers({ "Sec-Fetch-Site": "same-site" })), 403);
  expect(await jobs()).toEqual([]);
});
