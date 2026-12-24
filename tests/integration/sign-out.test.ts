import { eq, sql } from "drizzle-orm";
import { renderToStaticMarkup } from "react-dom/server";
import { beforeEach, describe, expect, test, vi } from "vitest";
import { OwnerMenu } from "@/app/(owner)/_slots/owner-menu";
import * as sessionRoute from "@/app/api/v1/session/route";
import {
  createSessionToken,
  hashSessionToken,
  sessionCookie,
  type OwnerAccount,
} from "@/features/auth/domain/session";
import { readOwnerProfile } from "@/features/auth/infrastructure/owner-profile";
import { createSession } from "@/features/auth/infrastructure/sessions";
import { ClientMessages } from "@/i18n/client-messages";
import type * as DatabaseModule from "@/platform/db";
import type { Database } from "@/platform/db";
import { signInWithLock } from "@/platform/db/instance-lock";
import { sessions } from "@/platform/db/schema";
import { logger } from "@/platform/logging";
import { expectContractResponse } from "@/tests/helpers/contract";
import { setupPostgres } from "./support/postgres";
import { APP_URL, asOwner, captureLog, newClient, OWNER, stubWebSettings } from "./support/web";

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

const PATH = "/api/v1/session";
const SAME_ORIGIN = { "Sec-Fetch-Site": "same-origin" };
const ENDED_COOKIE = "__Host-devboard_session=; HttpOnly; SameSite=Lax; Path=/; Max-Age=0; Secure";
const LIMIT = 60;

const postgres = setupPostgres();
let db: Database;
let lines: Record<string, unknown>[];
let events: Record<string, unknown>[];

beforeEach(async () => {
  stubWebSettings();
  lines = captureLog();
  events = [];
  vi.spyOn(logger, "audit").mockImplementation(
    (_message, fields) => void events.push(fields ?? {}),
  );
  db = (await postgres.createDatabase()).app;
  getWebDatabase.mockReturnValue(db);
});

const signIn = (account: OwnerAccount = OWNER) =>
  signInWithLock(db, (tx) => createSession(tx, asOwner(account)));
const cookieOf = (token: string) => sessionCookie(token, APP_URL).split(";")[0] ?? "";

const signOut = (
  token?: string,
  sent: Record<string, string> = { ...SAME_ORIGIN, ...newClient() },
) =>
  sessionRoute.DELETE(
    new Request(new URL(PATH, APP_URL), {
      method: "DELETE",
      headers: { ...sent, ...(token !== undefined && { Cookie: cookieOf(token) }) },
    }),
    { params: Promise.resolve({}) },
  );
const isStored = async (token: string) => {
  const rows = await db.select().from(sessions);
  return rows.some(({ tokenHash }) => tokenHash === hashSessionToken(token));
};
const expectAnswer = (answer: Response, status: number) =>
  expectContractResponse(answer, { method: "DELETE", path: PATH, status });
/** A refusal must not look like a sign-out to the browser. */
const expectBrowserKeepsAll = (answer: Response) => {
  expect(answer.headers.get("set-cookie")).toBeNull();
  expect(answer.headers.get("clear-site-data")).toBeNull();
};

describe("signing out", () => {
  test("the session row is deleted and the cookie is cleared", async () => {
    const [token, otherBrowser] = [await signIn(), await signIn()];

    const answer = await signOut(token);

    await expectAnswer(answer, 204);
    expect(answer.headers.getSetCookie()).toEqual([ENDED_COOKIE]);
    expect(await isStored(token)).toBe(false);
    expect(await isStored(otherBrowser)).toBe(true);
  });

  test("the old cookie gives 401", async () => {
    const token = await signIn();
    await signOut(token);

    const answer = await signOut(token);

    await expectAnswer(answer, 401);
    expectBrowserKeepsAll(answer);
  });

  test("the answer clears the browser cache with Clear-Site-Data", async () => {
    const answer = await signOut(await signIn());

    // Only the cache: cookies and storage hold the theme and the notice of T-155.
    expect(answer.headers.get("clear-site-data")).toBe('"cache"');
    expect(answer.headers.get("cache-control")).toBe("private, no-store");
  });

  test("only DELETE is there, so no link and no image can sign the owner out", () => {
    expect(Object.keys(sessionRoute)).toEqual(["DELETE"]);
  });
});

describe("the security log", () => {
  test("a sign-out records one security event, without personal data", async () => {
    const token = await signIn();

    await signOut(token);

    expect(events).toEqual([
      {
        action: "sign_out",
        actor: "owner",
        result: "success",
        scope: "current",
        requestId: lines[0]?.requestId,
      },
    ]);
    expect(lines).toHaveLength(1);
    for (const secret of [token, hashSessionToken(token), OWNER.login]) {
      expect(JSON.stringify([events, lines])).not.toContain(secret);
    }
  });

  test("a request without a session records no sign-out", async () => {
    await expectAnswer(await signOut(), 401);
    await expectAnswer(await signOut(createSessionToken()), 401);

    expect(events).toEqual([]);
  });
});

describe("a request that is refused or fails", () => {
  test.each([
    ["another site", { "Sec-Fetch-Site": "cross-site" }, "cross_site"],
    ["no headers of the check", {}, "missing_headers"],
  ])("%s: 403, and the session still works", async (_from, sent, reason) => {
    const token = await signIn();

    const answer = await signOut(token, { ...newClient(), ...sent });

    await expectAnswer(answer, 403);
    expectBrowserKeepsAll(answer);
    expect(await isStored(token)).toBe(true);
    expect(events).toEqual([expect.objectContaining({ action: "csrf_refusal", reason })]);
  });

  test("above the limit: 429, and the session still works", async () => {
    const client = { ...SAME_ORIGIN, ...newClient() };
    for (let count = 0; count < LIMIT; count += 1) await signOut(undefined, client);
    const token = await signIn();

    const answer = await signOut(token, client);

    await expectAnswer(answer, 429);
    expectBrowserKeepsAll(answer);
    expect(await isStored(token)).toBe(true);
    expect(events).toEqual([
      expect.objectContaining({ action: "rate_limit_hit", group: "other_changes" }),
    ]);
  });

  test("the deletion fails: 500, the browser keeps its cookie, and one event says so", async () => {
    const token = await signIn();
    vi.spyOn(db, "delete").mockImplementation(() => {
      throw new Error("connection lost");
    });

    const answer = await signOut(token);

    await expectAnswer(answer, 500);
    expectBrowserKeepsAll(answer);
    expect(await isStored(token)).toBe(true);
    expect(events).toEqual([
      expect.objectContaining({ action: "sign_out", scope: "current", result: "failed" }),
    ]);
  });
});

/** Runs both while the session is locked, so both have passed the owner check before either deletes. */
async function atTheSameMoment(token: string, start: () => Promise<Response>[]) {
  const waiting = await db.transaction(async (tx) => {
    const row = eq(sessions.tokenHash, hashSessionToken(token));
    await tx.select().from(sessions).where(row).for("update");
    const answers = start();
    await vi.waitUntil(
      async () => {
        const { rows } = await db.execute<{ count: number }>(
          sql`select count(distinct pid)::int as count from pg_locks where not granted and pid in
              (select pid from pg_stat_activity where datname = current_database())`,
        );
        return rows[0]?.count === answers.length;
      },
      { timeout: 30_000, interval: 20 },
    );
    // Not awaited here: they wait for the end of this transaction.
    return { answers };
  });
  return Promise.all(waiting.answers);
}

test("two requests at the same moment: one session has ended, so there is one event", async () => {
  const token = await signIn();

  const answers = await atTheSameMoment(token, () => [signOut(token), signOut(token)]);

  // Both tabs may leave: the session is gone, whoever ended it.
  for (const answer of answers) await expectAnswer(answer, 204);
  expect(await isStored(token)).toBe(false);
  expect(events).toEqual([
    expect.objectContaining({ action: "sign_out", scope: "current", result: "success" }),
  ]);
});

describe("the owner menu", () => {
  const PICTURE = "https://avatars.githubusercontent.com/u/4711?v=4";
  const from = (token?: string) =>
    pageHeaders.mockResolvedValue(
      new Headers({ ...newClient(), ...(token !== undefined && { cookie: cookieOf(token) }) }),
    );
  const show = async () =>
    renderToStaticMarkup(
      ClientMessages({ namespaces: ["common", "shell"], children: await OwnerMenu() }),
    );

  test("gets the profile of the owner with one query, beside the check of the session", async () => {
    from(await signIn({ ...OWNER, displayName: "Some Owner", avatarUrl: PICTURE }));
    const select = vi.spyOn(db, "select");

    const html = await show();

    expect(html).toContain(">Account menu for @some-owner</span>");
    expect(html).toContain("avatars.githubusercontent.com/u/4711");
    expect(select).toHaveBeenCalledTimes(2);
  });

  test("without a session it reads no profile and leads to the sign-in page", async () => {
    from(createSessionToken());
    await signIn();
    const select = vi.spyOn(db, "select");

    await expect(OwnerMenu()).rejects.toMatchObject({
      digest: "NEXT_REDIRECT;replace;/sign-in;307;",
    });

    expect(select).toHaveBeenCalledOnce();
  });

  test("a picture from another host is left out, and so is the number of the account", async () => {
    await signIn({ ...OWNER, avatarUrl: "https://avatars.test/next" });

    expect(await readOwnerProfile(db)).toEqual({
      login: "some-owner",
      displayName: null,
      avatarUrl: null,
    });
  });

  test("when a deletion takes the profile right after the check, there is no menu", async () => {
    from(await signIn());
    const select = db.select.bind(db);
    vi.spyOn(db, "select")
      .mockImplementationOnce(select)
      .mockImplementationOnce((() => ({ from: () => Promise.resolve([]) })) as never);

    expect(await OwnerMenu()).toBeNull();
  });
});
