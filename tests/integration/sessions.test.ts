import { eq, sql } from "drizzle-orm";
import { beforeEach, describe, expect, expectTypeOf, test, vi } from "vitest";
import { defineRoute } from "@/app/api/_route/define-route";
import {
  createSessionToken,
  hashSessionToken,
  sessionCookie,
  type OwnerAccount,
} from "@/features/auth/domain/session";
import { requireOwnerPage } from "@/features/auth/infrastructure/owner-page";
import {
  createSession,
  endAllSessions,
  endSession,
  isSessionActive,
} from "@/features/auth/infrastructure/sessions";
import type * as DatabaseModule from "@/platform/db";
import { openDatabase, type Database } from "@/platform/db";
import {
  deleteWithLock,
  signInWithLock,
  type LockedTransaction,
} from "@/platform/db/instance-lock";
import { ownerProfile, sessions } from "@/platform/db/schema";
import { noContent } from "@/platform/http/respond";
import { logger, type LogFields } from "@/platform/logging";
import { expectContractResponse } from "@/tests/helpers/contract";
import {
  backendOf,
  deleteEverything,
  deletionFirst,
  track,
  waitBehind,
  writerFirst,
} from "../support/deletion-race";
import { setupPostgres, type TestDatabase } from "./support/postgres";
import {
  APP_URL,
  asOwner,
  captureLog,
  newClient,
  OWNER,
  OWNER_ID,
  printAsNextDoes,
  stubWebSettings,
} from "./support/web";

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

const PATH = "/api/v1/github-connection";
const context = { params: Promise.resolve({}) };
const handler = vi.fn(() => noContent());
const route = defineRoute({ route: PATH, handler });

const postgres = setupPostgres();
let database: TestDatabase;
let db: Database;
let lines: Record<string, unknown>[];

beforeEach(async () => {
  stubWebSettings();
  lines = captureLog();
  handler.mockReset().mockImplementation(() => noContent());
  database = await postgres.createDatabase();
  db = database.app;
  getWebDatabase.mockReturnValue(db);
});

const signIn = (previousToken?: string, account: OwnerAccount = OWNER) =>
  signInWithLock(db, (tx) => createSession(tx, asOwner(account), previousToken));
const cookieOf = (token: string) => sessionCookie(token, APP_URL).split(";")[0] ?? "";
const get = (cookie?: string) =>
  route(
    new Request(new URL(PATH, APP_URL), {
      headers: { ...newClient(), ...(cookie !== undefined && { Cookie: cookie }) },
    }),
    context,
  );
const statusOf = async (token: string) => (await get(cookieOf(token))).status;
const isActive = (token: string) => isSessionActive(db, token, OWNER_ID);

/** Moves the times of a session into the past, as if it had been made and used earlier. */
async function age(
  token: string,
  { created = "0", seen = "0" }: { created?: string; seen?: string },
) {
  await db
    .update(sessions)
    .set({
      createdAt: sql`${sessions.createdAt} - ${created}::interval`,
      absoluteExpiresAt: sql`${sessions.absoluteExpiresAt} - ${created}::interval`,
      lastSeenAt: sql`${sessions.lastSeenAt} - ${seen}::interval`,
    })
    .where(eq(sessions.tokenHash, hashSessionToken(token)));
}

async function lastSeen(token: string): Promise<number> {
  const [row] = await db
    .select({ at: sessions.lastSeenAt })
    .from(sessions)
    .where(eq(sessions.tokenHash, hashSessionToken(token)));
  return row?.at.getTime() ?? Number.NaN;
}

describe("7 days idle and 30 days absolute", () => {
  test("the owner gets in with a new session", async () => {
    expect(await statusOf(await signIn())).toBe(204);
    expect(handler).toHaveBeenCalledOnce();
  });

  test.each([
    ["used 167 hours 59 minutes ago", { seen: "167 hours 59 minutes" }, 204],
    ["not used for 7 days", { created: "168 hours", seen: "168 hours" }, 401],
    [
      "719 hours 59 minutes old and in daily use",
      { created: "719 hours 59 minutes", seen: "1 day" },
      204,
    ],
    ["30 days old and in daily use", { created: "720 hours", seen: "1 day" }, 401],
    ["30 days old and used just now", { created: "720 hours" }, 401],
  ])("a session that is %s", async (_age, past, status) => {
    const token = await signIn();
    await age(token, past);

    expect(await statusOf(token)).toBe(status);
    expect(handler).toHaveBeenCalledTimes(status === 204 ? 1 : 0);
  });

  test("a new session ends 30 days after its creation by the clock of the database", async () => {
    vi.useFakeTimers({ toFake: ["Date"], now: new Date("2001-01-01T00:00:00Z") });
    try {
      const token = await signIn();

      const [row] = await db
        .select({
          life: sql<string>`extract(epoch from ${sessions.absoluteExpiresAt} - ${sessions.createdAt})::int`,
          isNow: sql<boolean>`${sessions.createdAt} > now() - interval '1 minute'`,
        })
        .from(sessions);
      expect(row).toEqual({ life: 30 * 24 * 3_600, isNow: true });
      expect(await isActive(token)).toBe(true);
    } finally {
      vi.useRealTimers();
    }
  });

  test("use never moves the absolute end", async () => {
    const token = await signIn();
    await age(token, { created: "10 days", seen: "2 days" });
    const end = () => db.select({ at: sessions.absoluteExpiresAt }).from(sessions);
    const before = await end();

    expect(await isActive(token)).toBe(true);

    expect(await end()).toEqual(before);
  });
});

describe("the exact limits", () => {
  // In one transaction the clock of the database stands still.
  test.each([
    ["used exactly 7 days ago", sessions.lastSeenAt, "168 hours", false],
    ["used a microsecond less ago", sessions.lastSeenAt, "167:59:59.999999", true],
    ["at its absolute end", sessions.absoluteExpiresAt, "0", false],
    ["a microsecond before its absolute end", sessions.absoluteExpiresAt, "-00:00:00.000001", true],
  ])("a session %s", async (_case, column, ago, isStillActive) => {
    const result = await signInWithLock(db, async (tx) => {
      const token = await createSession(tx, OWNER);
      const at = sql`now() - ${ago}::interval`;
      await tx
        .update(sessions)
        .set(column === sessions.lastSeenAt ? { lastSeenAt: at } : { absoluteExpiresAt: at })
        .where(eq(sessions.tokenHash, hashSessionToken(token)));
      return isSessionActive(tx as unknown as Database, token, OWNER_ID);
    });

    expect(result).toBe(isStillActive);
  });
});

describe("the last use", () => {
  test("is not written again within an hour, so most requests only read", async () => {
    const token = await signIn();
    await age(token, { seen: "59 minutes" });
    const before = await lastSeen(token);
    const update = vi.spyOn(db, "update");

    expect(await isActive(token)).toBe(true);

    expect(update).not.toHaveBeenCalled();
    expect(await lastSeen(token)).toBe(before);
  });

  test("is written after an hour, and gives 7 more days", async () => {
    const token = await signIn();
    await age(token, { seen: "6 days" });

    expect(await isActive(token)).toBe(true);
    await age(token, { seen: "6 days" });

    expect(await isActive(token)).toBe(true);
  });

  test("a refused request does not write it", async () => {
    const token = await signIn();
    await age(token, { seen: "8 days" });
    const before = await lastSeen(token);

    expect(await isActive(token)).toBe(false);

    expect(await lastSeen(token)).toBe(before);
  });

  test("changes only the session in use", async () => {
    const [mine, other] = [await signIn(), await signIn()];
    await age(mine, { seen: "2 hours" });
    await age(other, { seen: "2 hours" });
    const before = await lastSeen(other);

    await isActive(mine);

    expect(await lastSeen(mine)).toBeGreaterThan(before);
    expect(await lastSeen(other)).toBe(before);
  });
});

test("only the hash is stored", async () => {
  const token = await signIn();

  const { rows } = await db.execute(sql`select sessions::text as row from sessions`);

  expect(rows).toHaveLength(1);
  expect(JSON.stringify(rows)).toContain(hashSessionToken(token));
  expect(JSON.stringify(rows)).not.toContain(token);
  // Nobody gets in with what a database dump shows.
  expect((await get(cookieOf(hashSessionToken(token)))).status).toBe(401);
});

test("cookie flags", async () => {
  const token = await signIn();

  expect(sessionCookie(token, APP_URL).split("; ").toSorted()).toEqual(
    [
      `__Host-devboard_session=${token}`,
      "HttpOnly",
      "Max-Age=2592000",
      "Path=/",
      "SameSite=Lax",
      "Secure",
    ].toSorted(),
  );
});

describe("a request without a valid session", () => {
  const refused: [string, () => Promise<string | undefined>][] = [
    ["no cookie", () => Promise.resolve(undefined)],
    ["a malformed token", () => Promise.resolve(cookieOf("x' OR true --"))],
    ["an unknown token", () => Promise.resolve(cookieOf(createSessionToken()))],
    [
      "an expired session",
      async () => {
        const token = await signIn();
        await age(token, { seen: "8 days" });
        return cookieOf(token);
      },
    ],
    [
      "a valid cookie twice",
      async () => {
        const cookie = cookieOf(await signIn());
        return `${cookie}; ${cookie}`;
      },
    ],
    ["the name without its prefix", async () => cookieOf(await signIn()).replace("__Host-", "")],
    [
      "a session whose owner is gone",
      async () => {
        const cookie = cookieOf(await signIn());
        await db.delete(ownerProfile);
        return cookie;
      },
    ],
    [
      "a session of the owner before OWNER_GITHUB_ID was changed",
      async () => {
        const cookie = cookieOf(await signIn());
        await db.update(ownerProfile).set({ githubUserId: OWNER_ID + 1 });
        return cookie;
      },
    ],
  ];

  test.each(refused)("%s: 401, and the handler never runs", async (_case, prepare) => {
    const answer = await get(await prepare());

    await expectContractResponse(answer, { method: "GET", path: PATH, status: 401 });
    expect(handler).not.toHaveBeenCalled();
  });

  test("the answer and the log do not tell the cases apart", async () => {
    const answers = new Set<string>();
    for (const [, prepare] of refused) {
      const answer = await get(await prepare());
      const { requestId, ...problem } = (await answer.json()) as Record<string, unknown>;
      expect(requestId).toBeTypeOf("string");
      answers.add(JSON.stringify([answer.status, [...answer.headers], problem]));
    }

    expect(answers.size).toBe(1);
    const logged = lines.map(({ time, requestId, durationMs, ...line }) => {
      expect([time, requestId, durationMs]).not.toContain(undefined);
      return JSON.stringify(line);
    });
    expect(logged).toHaveLength(refused.length);
    expect(new Set(logged).size).toBe(1);
  });
});

describe("the database does not answer", () => {
  beforeEach(async () => {
    const broken = openDatabase("web", {
      environment: "test",
      databaseUrl: "postgres://nobody@127.0.0.1:1/none",
    });
    getWebDatabase.mockReturnValue(broken);
    await broken.$client.end();
  });

  test("nobody gets in, and the answer is the same for a valid and an unknown session", async () => {
    const answers = await Promise.all([
      get(cookieOf(await signIn())),
      get(cookieOf(createSessionToken())),
    ]);

    for (const answer of answers) {
      await expectContractResponse(answer, { method: "GET", path: PATH, status: 500 });
    }
    expect(handler).not.toHaveBeenCalled();
  });

  test("the log holds the error and neither the token nor its hash", async () => {
    const token = await signIn();

    await get(cookieOf(token));

    expect(lines).toHaveLength(1);
    expect(lines[0]).toMatchObject({ level: "error", status: 500 });
    expect(JSON.stringify(lines)).not.toContain(token);
    expect(JSON.stringify(lines)).not.toContain(hashSessionToken(token));
  });

  test("no way into the log prints the hash that the error of a failed query holds", async () => {
    const token = await signIn();
    const hash = hashSessionToken(token);
    getWebDatabase.mockReturnValue(db);
    await database.owner.execute(sql`alter table sessions rename to sessions_gone`);
    const error: unknown = await isActive(token).catch((thrown: unknown) => thrown);
    // Drizzle puts the parameters into its message, so an error must never be printed as it is.
    expect(String(error)).toContain(hash);

    expect(await statusOf(token)).toBe(500);
    logger.child({ requestId: "a" }).error("as an argument", {}, error);
    logger.child({ requestId: "a" }).error("as a field", { error } as unknown as LogFields);
    printAsNextDoes(error);

    expect(lines).toHaveLength(5);
    for (const line of lines) {
      expect(line).toMatchObject({ level: "error" });
      expect(JSON.stringify(line)).toContain('"sqlState":"42P01"');
    }
    expect(JSON.stringify(lines)).not.toContain(hash);
    expect(JSON.stringify(lines)).not.toContain(token);
  });

  test("a failed write of the last use lets nobody in", async () => {
    const token = await signIn();
    await age(token, { seen: "2 hours" });
    getWebDatabase.mockReturnValue(db);
    vi.spyOn(db, "update").mockImplementation(() => {
      throw new Error("connection lost");
    });

    expect(await statusOf(token)).toBe(500);
    expect(handler).not.toHaveBeenCalled();
  });
});

describe("A new token at each sign-in", () => {
  test("the token differs, and the previous session of that browser is gone", async () => {
    const [first, otherBrowser] = [await signIn(), await signIn()];

    const second = await signIn(first);

    expect(second).not.toBe(first);
    expect(await statusOf(first)).toBe(401);
    expect(await statusOf(second)).toBe(204);
    expect(await statusOf(otherBrowser)).toBe(204);
  });

  test("a sign-in that fails later keeps the previous session and stores no new one", async () => {
    const first = await signIn();

    await expect(
      signInWithLock(db, async (tx) => {
        await createSession(tx, OWNER, first);
        throw new Error("a later step failed");
      }),
    ).rejects.toThrow("a later step failed");

    expect(await statusOf(first)).toBe(204);
    expect(await db.$count(sessions)).toBe(1);
  });

  test("creating needs the lock, and ending all needs the one that waits for every sign-in", () => {
    type PlainTransaction = Parameters<Parameters<Database["transaction"]>[0]>[0];
    expectTypeOf<PlainTransaction>().not.toExtend<Parameters<typeof createSession>[0]>();
    expectTypeOf<LockedTransaction<"key share">>().not.toExtend<
      Parameters<typeof endAllSessions>[0]
    >();
    expectTypeOf<Database>().not.toExtend<Parameters<typeof createSession>[0]>();
    expectTypeOf<Database>().not.toExtend<Parameters<typeof endAllSessions>[0]>();
  });
});

describe("a change of the owner", () => {
  const NEXT: OwnerAccount = {
    githubUserId: OWNER_ID + 1,
    login: "next-owner",
    displayName: "Next Owner",
    avatarUrl: "https://avatars.test/next",
  };
  const profile = async () => (await db.select().from(ownerProfile))[0];
  const hashes = async () => (await db.select().from(sessions)).map(({ tokenHash }) => tokenHash);

  test("the old sessions stay refused after the new owner signs in, and after a change back", async () => {
    const old = [await signIn(), await signIn()];
    /** Which of the old sessions and of the new one get in with this `OWNER_GITHUB_ID`. */
    const activeFor = (ownerId: number, ...tokens: string[]) =>
      Promise.all([...old, ...tokens].map((token) => isSessionActive(db, token, ownerId)));

    expect(await activeFor(OWNER_ID)).toEqual([true, true]);
    expect(await activeFor(NEXT.githubUserId)).toEqual([false, false]);

    const next = await signIn(undefined, NEXT);
    expect(await activeFor(NEXT.githubUserId, next)).toEqual([false, false, true]);
    expect(await activeFor(OWNER_ID, next)).toEqual([false, false, false]);

    const again = await signIn();
    expect(await activeFor(OWNER_ID, next, again)).toEqual([false, false, false, true]);
    expect(await statusOf(old[0] ?? "")).toBe(401);
    expect(await statusOf(again)).toBe(204);
  });

  test("the profile is the one of the account that signed in", async () => {
    await signIn();
    expect(await profile()).toEqual({ onlyRow: true, ...OWNER });

    await signIn(undefined, NEXT);
    expect(await profile()).toEqual({ onlyRow: true, ...NEXT });
  });

  test("the same owner keeps the other sessions, also under a new login name", async () => {
    const first = await signIn();

    const second = await signIn(undefined, { ...OWNER, login: "renamed" });

    expect([await statusOf(first), await statusOf(second)]).toEqual([204, 204]);
    expect(await profile()).toMatchObject({ login: "renamed" });
  });

  test("sessions without a profile belong to nobody, so a sign-in ends them", async () => {
    const orphan = await signIn();
    await db.delete(ownerProfile);

    const token = await signIn();

    expect([await statusOf(orphan), await statusOf(token)]).toEqual([401, 204]);
  });

  test("a sign-in of the new owner that fails ends nothing and changes no profile", async () => {
    const old = await signIn();

    await expect(
      signInWithLock(db, async (tx) => {
        await createSession(tx, asOwner(NEXT));
        throw new Error("a later step failed");
      }),
    ).rejects.toThrow("a later step failed");

    expect(await statusOf(old)).toBe(204);
    expect(await profile()).toMatchObject({ githubUserId: OWNER_ID });
    expect(await db.$count(sessions)).toBe(1);
  });

  /** Runs both sign-ins so that the second one waits for the first, and gives their tokens. */
  async function inOrder(first: OwnerAccount, second: OwnerAccount): Promise<[string, string]> {
    const { token, waiting } = await signInWithLock(db, async (tx) => {
      const created = await createSession(tx, asOwner(first));
      const started = track(signIn(undefined, second));
      await waitBehind(database.owner, await backendOf(tx), started, "wait for the first sign-in");
      return { token: created, waiting: started };
    });
    const end = await waiting.settled;
    if (end.status === "rejected") throw end.reason;
    return [token, end.value];
  }

  test("two sign-ins of the new owner at the same time: both stay, the old session goes", async () => {
    await signIn();

    const tokens = await inOrder(NEXT, NEXT);

    expect((await hashes()).toSorted()).toEqual(tokens.map(hashSessionToken).toSorted());
  });

  test.each([
    ["with a stored profile", true],
    ["on an empty database", false],
  ])("two accounts at the same time, %s: only the stored one has a session", async (_case, has) => {
    if (has) await signIn();

    const [, second] = await inOrder(OWNER, NEXT);

    expect(await profile()).toMatchObject({ githubUserId: NEXT.githubUserId });
    expect(await hashes()).toEqual([hashSessionToken(second)]);
  });
});

describe("ending sessions", () => {
  test("one: the old cookie gets 401, and another browser stays signed in", async () => {
    const [mine, other] = [await signIn(), await signIn()];

    await endSession(db, mine);

    expect(await statusOf(mine)).toBe(401);
    expect(await statusOf(other)).toBe(204);
  });

  test("one that is already gone is no error", async () => {
    const token = await signIn();

    await Promise.all([endSession(db, token), endSession(db, token)]);
    await endSession(db, token);

    expect(await db.$count(sessions)).toBe(0);
  });

  test("all: every cookie gets 401, also the one in use", async () => {
    const tokens = [await signIn(), await signIn(), await signIn()];

    await deleteWithLock(db, (tx) => endAllSessions(tx));

    expect(await Promise.all(tokens.map(statusOf))).toEqual([401, 401, 401]);
  });
});

describe("at the same time as the deletion of all data", () => {
  test("a sign-in that has the lock first leaves no session", async () => {
    const { writer, tablesWithRows } = await writerFirst(database, sessions, () => signIn());

    expect(writer.status).toBe("fulfilled");
    expect(tablesWithRows).toEqual([]);
  });

  test("a sign-in that waits is a new one: only its session is left", async () => {
    const before = await signIn();

    const { writer } = await deletionFirst(database, () => signIn(before));

    if (writer.status === "rejected") throw writer.reason;
    const left = await db.select({ hash: sessions.tokenHash }).from(sessions);
    expect(left).toEqual([{ hash: hashSessionToken(writer.value) }]);
  });

  test("a last use that waits for the deletion brings no session back", async () => {
    const token = await signIn();
    await age(token, { seen: "2 days" });

    const { use } = await deleteWithLock(db, async (tx) => {
      await deleteEverything(tx);
      const started = track(isActive(token));
      await waitBehind(database.owner, await backendOf(tx), started, "wait for the deletion");
      return { use: started };
    });

    expect((await use.settled).status).toBe("fulfilled");
    expect(await db.$count(sessions)).toBe(0);
    expect(await isActive(token)).toBe(false);
  });

  test("a last use that is written first is deleted too", async () => {
    const token = await signIn();
    await age(token, { seen: "2 days" });

    // In a transaction, so that its write can stay open until the deletion waits for it.
    const { deletion } = await db.transaction(async (tx) => {
      expect(await isSessionActive(tx as unknown as Database, token, OWNER_ID)).toBe(true);
      const started = track(deleteWithLock(db, deleteEverything));
      await waitBehind(database.owner, await backendOf(tx), started, "wait for the last use");
      return { deletion: started };
    });

    expect((await deletion.settled).status).toBe("fulfilled");
    expect(await db.$count(sessions)).toBe(0);
  });
});

describe("at the same time", () => {
  test("a session that expires during a request: the request ends, the next one gets 401", async () => {
    const token = await signIn();
    handler.mockImplementationOnce((async () => {
      await age(token, { seen: "8 days" });
      return noContent();
    }) as unknown as () => Response);

    expect(await statusOf(token)).toBe(204);
    expect(await statusOf(token)).toBe(401);
  });

  /** Runs `change` between the check of a session and the write of its last use. */
  function beforeLastUse(change: () => Promise<void>): void {
    const update = db.update.bind(db);
    vi.spyOn(db, "update").mockImplementationOnce((() => {
      const statement = update(sessions);
      return {
        set: (values: Parameters<typeof statement.set>[0]) => ({
          where: async (condition: Parameters<ReturnType<typeof statement.set>["where"]>[0]) => {
            await change();
            await statement.set(values).where(condition);
          },
        }),
      };
    }) as unknown as typeof db.update);
  }

  test("a session that ends between the check and the write of the last use stays ended", async () => {
    const token = await signIn();
    await age(token, { seen: "2 hours" });
    beforeLastUse(() => endSession(db, token));

    await isActive(token);

    expect(await db.$count(sessions)).toBe(0);
    expect(await statusOf(token)).toBe(401);
  });

  test("a session that expires between the check and the write is not extended", async () => {
    const token = await signIn();
    await age(token, { seen: "2 hours" });
    beforeLastUse(() => age(token, { seen: "8 days" }));

    await isActive(token);

    expect(await statusOf(token)).toBe(401);
  });

  test("many requests: all get in, and the last use is written once", async () => {
    const requests = 6;
    const token = await signIn();
    await age(token, { seen: "2 hours" });
    /** Every write of the row moves it one place further. */
    const place = async () => {
      const { rows } = await db.execute(sql`select ctid::text from sessions`);
      return Number(/,(\d+)\)/.exec(String(rows[0]?.ctid))?.[1]);
    };
    const waiting = async () => {
      const { rows } = await db.execute(
        sql`select pid from pg_stat_activity where wait_event_type = 'Lock' and datname = current_database()`,
      );
      return rows.length;
    };
    const before = await place();

    // The row is locked until each request has seen the old time and wants to write.
    let answers: Promise<boolean[]> | undefined;
    await db.transaction(async (tx) => {
      await tx.select().from(sessions).for("update");
      answers = Promise.all(Array.from({ length: requests }, () => isActive(token)));
      await vi.waitFor(async () => expect(await waiting()).toBe(requests), { timeout: 4_000 });
    });

    expect(await answers).toEqual(Array.from({ length: requests }, () => true));
    expect(await place()).toBe(before + 1);
  });

  test("a request and a sign-out: whoever comes first, the session is gone afterwards", async () => {
    for (let round = 0; round < 10; round += 1) {
      const token = await signIn();
      await age(token, { seen: "2 hours" });

      const [status] = await Promise.all([statusOf(token), endSession(db, token)]);

      expect([204, 401]).toContain(status);
      expect(await statusOf(token)).toBe(401);
    }
  });
});

describe("the guard of pages", () => {
  const open = (cookie?: string, sent: Record<string, string> = newClient()) => {
    pageHeaders.mockResolvedValue(
      new Headers({ ...sent, ...(cookie !== undefined && { cookie }) }),
    );
    return requireOwnerPage();
  };

  test("the owner gets in", async () => {
    await expect(open(cookieOf(await signIn()))).resolves.toBeUndefined();
  });

  test("without a session, or with an expired one, the page goes to S0", async () => {
    const token = await signIn();
    await age(token, { created: "30 days" });
    const toSignIn = { digest: "NEXT_REDIRECT;replace;/sign-in;307;" };

    await expect(open()).rejects.toMatchObject(toSignIn);
    await expect(open(cookieOf(token))).rejects.toMatchObject(toSignIn);
  });

  test("an outage is no reason to sign in: the error reaches the error page (NR-015)", async () => {
    const cookie = cookieOf(await signIn());
    getWebDatabase.mockImplementation(() => {
      throw new Error("the database is down");
    });

    await expect(open(cookie)).rejects.toThrow("the database is down");
  });

  /** Opens 300 pages, each with another unknown session. That is all a client may read in a minute. */
  const useUpLimit = async (sent: Record<string, string>) => {
    for (let count = 0; count < 300; count += 1) {
      await expect(open(cookieOf(createSessionToken()), sent)).rejects.toMatchObject({
        digest: "NEXT_REDIRECT;replace;/sign-in;307;",
      });
    }
  };

  test("a client at the limit of 300 pages a minute costs no query, and sees the error page", async () => {
    const audit = vi.spyOn(logger, "audit").mockImplementation(() => {});
    const flood = newClient();
    await useUpLimit(flood);
    expect(audit).not.toHaveBeenCalled();
    getWebDatabase.mockClear();

    await expect(open(cookieOf(await signIn()), flood)).rejects.toMatchObject({
      code: "rate_limited",
      digest: "RATE_LIMITED",
    });

    expect(getWebDatabase).not.toHaveBeenCalled();
    expect(audit).toHaveBeenCalledExactlyOnceWith(
      "security event",
      expect.objectContaining({ action: "rate_limit_hit", group: "reads" }),
    );
  });

  test("images and frames of another site do not use up the limit of the owner", async () => {
    const client = newClient();
    const foreign = { ...client, "Sec-Fetch-Site": "cross-site" };
    const image = { ...foreign, "Sec-Fetch-Mode": "no-cors", "Sec-Fetch-Dest": "image" };
    const frame = { ...foreign, "Sec-Fetch-Mode": "navigate", "Sec-Fetch-Dest": "iframe" };
    await useUpLimit(image);
    getWebDatabase.mockClear();
    await useUpLimit(frame);
    expect(getWebDatabase).not.toHaveBeenCalled();

    const cookie = cookieOf(await signIn());
    await expect(open(cookie, client)).resolves.toBeUndefined();
    // A link on another site opens a page as before.
    const link = { ...foreign, "Sec-Fetch-Mode": "navigate", "Sec-Fetch-Dest": "document" };
    await expect(open(cookie, link)).resolves.toBeUndefined();
  });

  test("a layout, a page and its metadata check one request once, also when it is refused", async () => {
    const select = vi.spyOn(db, "select");
    for (const cookie of [cookieOf(await signIn()), cookieOf(createSessionToken())]) {
      select.mockClear();
      pageHeaders.mockResolvedValue(new Headers({ ...newClient(), cookie }));

      const [first, ...others] = await Promise.allSettled([requireOwnerPage(), requireOwnerPage()]);

      expect(others).toEqual([first]);
      expect(select).toHaveBeenCalledOnce();
    }
  });

  test("a flood without a session does not lock the owner out, also with a forged address", async () => {
    const owner = "203.0.113.77";
    await useUpLimit({ "X-Forwarded-For": `${owner}, 203.0.113.66` });

    await expect(
      open(cookieOf(await signIn()), { "X-Forwarded-For": owner }),
    ).resolves.toBeUndefined();
  });

  test("pages and routes count apart, so that neither uses up the other", async () => {
    const client = newClient();
    await useUpLimit(client);
    const cookie = cookieOf(await signIn());

    const answer = await route(
      new Request(new URL(PATH, APP_URL), { headers: { ...client, cookie } }),
      context,
    );

    expect(answer.status).toBe(204);
  });
});
