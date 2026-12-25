import { eq, sql } from "drizzle-orm";
import { beforeAll, beforeEach, describe, expect, test, vi } from "vitest";
import * as sessionsRoute from "@/app/api/v1/sessions/route";
import { createSessionToken, hashSessionToken } from "@/features/auth/domain/session";
import { requireOwnerPage } from "@/features/auth/infrastructure/owner-page";
import { createSession, endAllSessions } from "@/features/auth/infrastructure/sessions";
import { noticeFor, SIGNED_OUT_NOTICE } from "@/features/auth/ui/sign-in/notice";
import type * as DatabaseModule from "@/platform/db";
import type { Database } from "@/platform/db";
import { deleteWithLock, signInWithLock } from "@/platform/db/instance-lock";
import { sessions } from "@/platform/db/schema";
import { logger } from "@/platform/logging";
import { expectContractResponse } from "@/tests/helpers/contract";
import { OWNER } from "@/tools/fake-github/app";
import { startFakeGithub, type FakeGithub } from "@/tools/fake-github/server";
import { backendOf, track, waitBehind, type Tracked } from "../support/deletion-race";
import { setupPostgres, type TestDatabase } from "./support/postgres";
import { ATTEMPT, Browser, CALLBACK, locationOf } from "./support/sign-in";
import { APP_URL, asOwner, captureLog, newClient, stubWebSettings } from "./support/web";

const { getWebDatabase, pageHeaders } = vi.hoisted(() => ({
  getWebDatabase: vi.fn<() => Database>(),
  pageHeaders: vi.fn<() => Promise<Headers>>(),
}));
vi.mock("@/platform/db", async (importOriginal) => ({
  ...(await importOriginal<typeof DatabaseModule>()),
  getWebDatabase,
}));
// Outside a request of Next.js there are no headers to read.
vi.mock("next/headers", () => ({ headers: pageHeaders }));

const PATH = "/api/v1/sessions";
const SAME_ORIGIN = { "Sec-Fetch-Site": "same-origin" };
const SESSION = "__Host-devboard_session";
const NOTICE = "__Host-devboard_signed_out";
const LIMIT = 60;
/** The pool of `web` (ADR-0007). */
const POOL = 10;

const postgres = setupPostgres();
let database: TestDatabase;
let db: Database;
let fake: FakeGithub;
let lines: Record<string, unknown>[];
let events: Record<string, unknown>[];

beforeAll(async () => {
  fake = await startFakeGithub();
  return () => fake.close();
});

beforeEach(async () => {
  stubWebSettings();
  // The configuration is read once in a process, so every test has the same.
  vi.stubEnv("OWNER_GITHUB_ID", String(OWNER.id));
  vi.stubEnv("GITHUB_API_URL", fake.urls.api);
  vi.stubEnv("GITHUB_WEB_URL", fake.urls.web);
  vi.stubEnv("GITHUB_CLIENT_ID", fake.credentials.clientId);
  vi.stubEnv("GITHUB_CLIENT_SECRET", fake.credentials.clientSecret);
  fake.control.reset();
  fake.control.updateApp({ callbackUrls: [`${APP_URL}${CALLBACK}`] });
  lines = captureLog();
  events = [];
  vi.spyOn(logger, "audit").mockImplementation(
    (_message, fields) => void events.push(fields ?? {}),
  );
  database = await postgres.createDatabase();
  db = database.app;
  getWebDatabase.mockReturnValue(db);
});

const cookieHeader = ({ cookies }: Browser) =>
  [...cookies].map(([name, value]) => `${name}=${value}`).join("; ");

/** A browser that the owner has signed in with, through the real routes. */
async function signedIn(): Promise<Browser> {
  const browser = new Browser();
  expect(locationOf(await browser.signIn())).toBe("/onboarding");
  // What a test looks for comes after this.
  events = [];
  return browser;
}
const signOutEverywhere = (
  browser: Browser,
  sent: Record<string, string> = { ...SAME_ORIGIN, ...newClient() },
) =>
  sessionsRoute.DELETE(
    new Request(new URL(PATH, APP_URL), {
      method: "DELETE",
      headers: { ...sent, ...(browser.cookies.size > 0 && { Cookie: cookieHeader(browser) }) },
    }),
    { params: Promise.resolve({}) },
  );
const statuses = (...browsers: Browser[]) => Promise.all(browsers.map((each) => each.status()));
const expectAnswer = (answer: Response, status: number) =>
  expectContractResponse(answer, { method: "DELETE", path: PATH, status });
/** A refusal must neither look like a sign-out to the browser nor give it the notice. */
const expectBrowserKeepsAll = (answer: Response) => {
  expect(answer.headers.get("set-cookie")).toBeNull();
  expect(answer.headers.get("clear-site-data")).toBeNull();
};
const signOutEvents = () => events.filter(({ action }) => action === "sign_out");
const eventWith = (result: "success" | "failed"): unknown =>
  expect.objectContaining({ action: "sign_out", scope: "all", result });

async function valueOf<T>(work: Tracked<T>): Promise<T> {
  const end = await work.settled;
  if (end.status === "rejected") throw end.reason;
  return end.value;
}

describe("ending every session", () => {
  test("two sessions: both old cookies give 401 at their next request", async () => {
    const [mine, other] = [await signedIn(), await signedIn()];
    expect(await statuses(mine, other)).toEqual([204, 204]);

    const answer = await signOutEverywhere(mine);

    await expectAnswer(answer, 204);
    expect(await db.$count(sessions)).toBe(0);
    expect(await statuses(mine, other)).toEqual([401, 401]);
  });

  test("a page request of the other browser leads to sign-in", async () => {
    const [mine, other] = [await signedIn(), await signedIn()];
    pageHeaders.mockImplementation(() =>
      Promise.resolve(new Headers({ ...newClient(), cookie: cookieHeader(other) })),
    );
    await expect(requireOwnerPage()).resolves.toBeUndefined();

    await signOutEverywhere(mine);

    await expect(requireOwnerPage()).rejects.toMatchObject({
      digest: "NEXT_REDIRECT;replace;/sign-in;307;",
    });
  });

  test("a second call after success gives 401 and no notice cookie", async () => {
    const mine = await signedIn();
    await signOutEverywhere(mine);

    const answer = await signOutEverywhere(mine);

    await expectAnswer(answer, 401);
    expectBrowserKeepsAll(answer);
    expect(signOutEvents()).toEqual([eventWith("success")]);
  });

  test("a new sign-in works", async () => {
    const [mine, other] = [await signedIn(), await signedIn()];
    const old = mine.token;
    await signOutEverywhere(mine);

    await mine.signIn();

    expect(mine.token).not.toBe(old);
    expect(await statuses(mine, other)).toEqual([204, 401]);
  });

  test("a new sign-in ends the notice, because a session exists again", async () => {
    const mine = await signedIn();
    await signOutEverywhere(mine);
    mine.cookies.set(NOTICE, SIGNED_OUT_NOTICE.value);
    const notice = () => noticeFor({ signedOut: "all" }, cookieHeader(mine), APP_URL);
    expect(notice()).toBe("signedOutEverywhere");

    await mine.signIn();

    expect(notice()).toBeUndefined();
  });

  test("a sign-in that is still at GitHub goes on: no session ends it, and it is a new one", async () => {
    const mine = await signedIn();
    const waiting = new Browser();
    const [back, ownBack] = [await waiting.begin(), await mine.begin()];

    const answer = await signOutEverywhere(mine);

    expect(answer.headers.getSetCookie().join()).not.toContain(ATTEMPT);
    await waiting.finish(back);
    await mine.finish(ownBack);
    expect(await statuses(waiting, mine)).toEqual([204, 204]);
  });

  test("only DELETE is there, so no link and no image can end the sessions", () => {
    expect(Object.keys(sessionsRoute)).toEqual(["DELETE"]);
  });
});

describe("what the 204 gives the browser", () => {
  test("the notice cookie is HttpOnly and ends after 60 seconds", async () => {
    const answer = await signOutEverywhere(await signedIn());

    expect(answer.headers.getSetCookie()).toEqual([
      `${SESSION}=; HttpOnly; SameSite=Lax; Path=/; Max-Age=0; Secure`,
      `${NOTICE}=all; HttpOnly; SameSite=Lax; Path=/; Max-Age=60; Secure`,
    ]);
  });

  test("the sign-in page takes this cookie for its notice, and nothing without it", async () => {
    const answer = await signOutEverywhere(await signedIn());

    const sent = answer.headers.getSetCookie().map((line) => line.split(";")[0]);
    const query = { signedOut: "all" };
    expect(noticeFor(query, sent.at(1) ?? null, APP_URL)).toBe("signedOutEverywhere");
    expect(noticeFor({}, sent.at(1) ?? null, APP_URL)).toBeUndefined();
    expect(noticeFor(query, sent.at(0) ?? null, APP_URL)).toBeUndefined();
    expect(noticeFor(query, null, APP_URL)).toBeUndefined();
  });

  test("the 204 carries Clear-Site-Data with cache only", async () => {
    const answer = await signOutEverywhere(await signedIn());

    // Cookies and storage hold the notice and the theme.
    expect(answer.headers.get("clear-site-data")).toBe('"cache"');
    expect(answer.headers.get("cache-control")).toBe("private, no-store");
  });
});

describe("the security log", () => {
  test("it records one sign-out event with the scope all", async () => {
    const [mine, other] = [await signedIn(), await signedIn()];
    const secrets = [mine, other].flatMap(({ token = "" }) => [token, hashSessionToken(token)]);
    lines.length = 0;

    await signOutEverywhere(mine);

    expect(events).toEqual([
      {
        action: "sign_out",
        actor: "owner",
        result: "success",
        scope: "all",
        requestId: lines[0]?.requestId,
      },
    ]);
    expect(lines).toHaveLength(1);
    expect(secrets).toHaveLength(4);
    for (const secret of [...secrets, OWNER.login]) {
      expect(secret).not.toBe("");
      expect(JSON.stringify([events, lines])).not.toContain(secret);
    }
  });
});

describe("a request that is refused", () => {
  test("no session: 401", async () => {
    const other = await signedIn();
    const unknown = new Browser();
    unknown.cookies.set(SESSION, createSessionToken());

    for (const browser of [new Browser(), unknown]) {
      const answer = await signOutEverywhere(browser);
      await expectAnswer(answer, 401);
      expectBrowserKeepsAll(answer);
    }

    expect(await statuses(other)).toEqual([204]);
    expect(events).toEqual([]);
  });

  test.each([
    ["another site", { "Sec-Fetch-Site": "cross-site" }, "cross_site"],
    ["no headers of the check", {}, "missing_headers"],
  ])("%s: 403 and both sessions still work", async (_from, sent, reason) => {
    const [mine, other] = [await signedIn(), await signedIn()];

    const answer = await signOutEverywhere(mine, { ...newClient(), ...sent });

    await expectAnswer(answer, 403);
    expectBrowserKeepsAll(answer);
    expect(await statuses(mine, other)).toEqual([204, 204]);
    expect(events).toEqual([expect.objectContaining({ action: "csrf_refusal", reason })]);
  });

  test("above the limit: 429 and both sessions still work", async () => {
    const [mine, other] = [await signedIn(), await signedIn()];
    const client = { ...SAME_ORIGIN, ...newClient() };
    for (let count = 0; count < LIMIT; count += 1) await signOutEverywhere(new Browser(), client);

    const answer = await signOutEverywhere(mine, client);

    await expectAnswer(answer, 429);
    expectBrowserKeepsAll(answer);
    expect(await statuses(mine, other)).toEqual([204, 204]);
    expect(events).toEqual([
      expect.objectContaining({ action: "rate_limit_hit", group: "other_changes" }),
    ]);
  });
});

describe("when the database fails", () => {
  const refuseDeletion = sql`revoke delete on sessions from devboard_app`;
  /** Refuses at the end of the transaction, when the rows are already deleted in it. */
  const refuseCommit = sql`
    create function refuse() returns trigger language plpgsql as $$ begin raise 'refused'; end $$;
    create constraint trigger refuse after delete on sessions deferrable initially deferred
      for each row execute function refuse()`;

  test.each([
    ["a failed deletion", refuseDeletion],
    ["a failed commit", refuseCommit],
  ])("%s gives 500 and both sessions still work", async (_what, refuse) => {
    const [mine, other] = [await signedIn(), await signedIn()];
    await database.owner.execute(refuse);

    const answer = await signOutEverywhere(mine);

    await expectAnswer(answer, 500);
    expectBrowserKeepsAll(answer);
    expect(await statuses(mine, other)).toEqual([204, 204]);
    expect(events).toEqual([eventWith("failed")]);
  });

  test("after 5 seconds without the lock: 500, and all sessions still work", async () => {
    const [mine, other] = [await signedIn(), await signedIn()];
    lines.length = 0;

    const { answer, waitedMs } = await signInWithLock(database.owner, async () => {
      const startedAt = performance.now();
      const given = await signOutEverywhere(mine);
      return { answer: given, waitedMs: performance.now() - startedAt };
    });

    await expectAnswer(answer, 500);
    expectBrowserKeepsAll(answer);
    expect(waitedMs).toBeGreaterThan(4_900);
    expect(JSON.stringify(lines)).toContain("InstanceLockTimeoutError");
    expect(await statuses(mine, other)).toEqual([204, 204]);
    expect(events).toEqual([eventWith("failed")]);
  });
});

/** Two connections, and PostgreSQL says who waits for whom. The barrier stops the first at its write. */
describe("a sign-in at the same moment", () => {
  async function race(first: () => Promise<Response>, second: () => Promise<Response>) {
    const both = await database.owner.transaction(async (barrier) => {
      await barrier.execute(sql`lock table sessions in share mode`);
      const leader = track(first());
      const pid = await waitBehind(
        database.owner,
        await backendOf(barrier),
        leader,
        "write to sessions",
      );
      const follower = track(second());
      await waitBehind(database.owner, pid, follower, "wait for the first");
      return { leader, follower };
    });
    return { first: await valueOf(both.leader), second: await valueOf(both.follower) };
  }

  test("a sign-in that has the lock first: its session ends too", async () => {
    const [mine, other, late] = [await signedIn(), await signedIn(), new Browser()];
    const back = await late.begin();

    const answers = await race(
      () => late.finish(back),
      () => signOutEverywhere(mine),
    );

    expect(locationOf(answers.first)).toBe("/onboarding");
    expect(late.token).toBeDefined();
    await expectAnswer(answers.second, 204);
    expect(await statuses(mine, other, late)).toEqual([401, 401, 401]);
    expect(signOutEvents()).toEqual([eventWith("success")]);
  });

  test("a sign-in that waits for the lock: its session stays", async () => {
    const [mine, other, late] = [await signedIn(), await signedIn(), new Browser()];
    const back = await late.begin();

    const answers = await race(
      () => signOutEverywhere(mine),
      () => late.finish(back),
    );

    await expectAnswer(answers.first, 204);
    expect(locationOf(answers.second)).toBe("/onboarding");
    expect(await statuses(mine, other, late)).toEqual([401, 401, 204]);
    expect(await db.$count(sessions)).toBe(1);
  });
});

describe("a session that ends while its request waits for the lock", () => {
  test("ends no newer session: 401, no notice and no event", async () => {
    const mine = await signedIn();

    // The first of two calls ends everything, and the owner signs in again before the second has the lock.
    const { waiting, token } = await deleteWithLock(db, async (tx) => {
      const started = track(signOutEverywhere(mine));
      await waitBehind(database.owner, await backendOf(tx), started, "wait for the lock");
      await endAllSessions(tx);
      const owner = asOwner({
        githubUserId: OWNER.id,
        login: OWNER.login,
        displayName: null,
        avatarUrl: null,
      });
      return { waiting: started, token: await createSession(tx, owner) };
    });

    const answer = await valueOf(waiting);
    await expectAnswer(answer, 401);
    expectBrowserKeepsAll(answer);
    const isNewSession = eq(sessions.tokenHash, hashSessionToken(token));
    expect(await db.$count(sessions)).toBe(1);
    expect(await db.$count(sessions, isNewSession)).toBe(1);
    expect(signOutEvents()).toEqual([]);
  });

  test("a new sign-in of the same browser replaced it: 401, and nothing claims that all have ended", async () => {
    const [mine, other] = [await signedIn(), await signedIn()];
    const again = new Browser();
    for (const [name, value] of mine.cookies) again.cookies.set(name, value);
    const back = await again.begin();

    const { waiting, signIn } = await database.owner.transaction(async (barrier) => {
      await barrier.execute(sql`lock table sessions in share mode`);
      const started = track(again.finish(back));
      const holder = await backendOf(barrier);
      const pid = await waitBehind(database.owner, holder, started, "write to sessions");
      const call = track(signOutEverywhere(mine));
      await waitBehind(database.owner, pid, call, "wait for the sign-in");
      return { waiting: call, signIn: started };
    });

    await valueOf(signIn);
    const answer = await valueOf(waiting);
    await expectAnswer(answer, 401);
    expectBrowserKeepsAll(answer);
    expect(await statuses(mine, other, again)).toEqual([401, 204, 204]);
    expect(signOutEvents()).toEqual([]);
  });

  test("as many calls as the pool has connections: one ends the sessions, the others get 401", async () => {
    const mine = await signedIn();

    const calls = await signInWithLock(database.owner, async () => {
      const started = Array.from({ length: POOL }, () => signOutEverywhere(mine));
      await vi.waitUntil(
        async () => {
          const { rows } = await database.owner.execute<{ count: number }>(
            sql`select count(distinct pid)::int as count from pg_locks where not granted`,
          );
          return rows[0]?.count === POOL;
        },
        { timeout: 4_000, interval: 20 },
      );
      // Not awaited here: they wait for the end of this transaction.
      return { started };
    });

    const answers = await Promise.all(calls.started);
    const others = Array.from({ length: POOL - 1 }, () => 401);
    expect(answers.map(({ status }) => status).toSorted()).toEqual([204, ...others]);
    expect(signOutEvents()).toEqual([eventWith("success")]);
  });
});
