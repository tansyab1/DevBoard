import { sql } from "drizzle-orm";
import { beforeAll, beforeEach, describe, expect, expectTypeOf, test, vi } from "vitest";
import { GET as callbackRoute } from "@/app/auth/github/callback/route";
import { GET as startRoute } from "@/app/auth/github/start/route";
import { readRefusedAccount } from "@/features/auth/domain/attempt";
import { hashSessionToken, type OwnerAccount } from "@/features/auth/domain/session";
import type { createSession } from "@/features/auth/infrastructure/sessions";
import { recordUsageEvent } from "@/features/usage/application/ports/record-event";
import type * as ConfigModule from "@/platform/config";
import type * as DatabaseModule from "@/platform/db";
import { openDatabase, type Database } from "@/platform/db";
import { deleteWithLock, signInWithLock } from "@/platform/db/instance-lock";
import { instanceState, ownerProfile, sessions, usageEvents } from "@/platform/db/schema";
import { expectContractResponse } from "@/tests/helpers/contract";
import { OWNER, VISITOR } from "@/tools/fake-github/app";
import { TOKEN_MARKER } from "@/tools/fake-github/auth";
import { startFakeGithub, type FakeGithub } from "@/tools/fake-github/server";
import { deleteEverything, deletionFirst, writerFirst } from "../support/deletion-race";
import { setupPostgres, type TestDatabase } from "./support/postgres";
import {
  ATTEMPT,
  Browser,
  CALLBACK,
  context,
  finishDuringHang,
  locationOf,
  readEveryTable,
  START,
} from "./support/sign-in";
import { APP_URL, captureLog, newClient, stubWebSettings } from "./support/web";

const { getWebDatabase, recordSecurityEvent } = vi.hoisted(() => ({
  getWebDatabase: vi.fn<() => Database>(),
  recordSecurityEvent: vi.fn(),
}));
vi.mock("@/platform/db", async (importOriginal) => ({
  ...(await importOriginal<typeof DatabaseModule>()),
  getWebDatabase,
}));
// The real one keeps the first configuration, but each test sets its own.
vi.mock("@/platform/config", async (importOriginal) => {
  const original = await importOriginal<typeof ConfigModule>();
  const getConfig: typeof original.getConfig = (name) => original.readConfig(name, process.env);
  return { ...original, getConfig };
});
vi.mock("@/platform/logging/security-events", () => ({ recordSecurityEvent }));
// The real ones, watched.
vi.mock("@/platform/db/instance-lock", { spy: true });
vi.mock("@/features/usage/application/ports/record-event", { spy: true });

const FAILED = "/sign-in?error=sign_in_failed";

const postgres = setupPostgres();
let database: TestDatabase;
let db: Database;
let fake: FakeGithub;
let lines: Record<string, unknown>[];

beforeAll(async () => {
  fake = await startFakeGithub();
  return () => fake.close(); // Only runs if it has started.
});

beforeEach(async () => {
  stubWebSettings();
  useOrigin(APP_URL);
  vi.stubEnv("OWNER_GITHUB_ID", String(OWNER.id));
  vi.stubEnv("GITHUB_API_URL", fake.urls.api);
  vi.stubEnv("GITHUB_WEB_URL", fake.urls.web);
  vi.stubEnv("GITHUB_CLIENT_ID", fake.credentials.clientId);
  vi.stubEnv("GITHUB_CLIENT_SECRET", fake.credentials.clientSecret);
  lines = captureLog();
  recordSecurityEvent.mockReset();
  vi.mocked(recordUsageEvent).mockReset();
  database = await postgres.createDatabase();
  db = database.app;
  getWebDatabase.mockReturnValue(db);
});

/** Resets the fake GitHub, with the callback address of this DevBoard. */
function useOrigin(appUrl: string): void {
  vi.stubEnv("APP_URL", appUrl);
  fake.control.reset();
  fake.control.updateApp({ callbackUrls: [`${appUrl}${CALLBACK}`] });
}

const statusOfInstance = async () => (await db.select().from(instanceState))[0]?.status;
const revocations = () =>
  fake.control.requests({ kind: "user_token_revocation" }).map(({ status }) => status);
const requestsTo = (kind: string) => fake.control.requests({ kind }).length;
/** One event of this kind and no other. */
const expectEvent = (event: object) => {
  expect(recordSecurityEvent.mock.calls).toEqual([
    [{ ...event, requestId: expect.any(String) as unknown }],
  ]);
};
const answerInstead = (kind: string, body: unknown, status = 200, headers = {}) =>
  fake.control.addFault({ match: { kind }, effect: { type: "answer", status, body, headers } });

/** Refusals of an answer that does not belong to the attempt of this browser. That attempt goes on. */
const FOREIGN = ["missing_verifier", "invalid_state"];

/** The refusal that everybody sees in the same way: the sign-in page and no session. It ends its own attempt. */
async function expectFailed(answer: Response, browser: Browser, reason = ""): Promise<void> {
  const isForeign = FOREIGN.includes(reason);
  await expectContractResponse(answer, { method: "GET", path: CALLBACK, status: 303 });
  expect(locationOf(answer)).toBe(FAILED);
  expect(answer.headers.getSetCookie()).toEqual(
    isForeign ? [] : [`${ATTEMPT}=; HttpOnly; SameSite=Lax; Path=/; Max-Age=0; Secure`],
  );
  expect(answer.headers.get("cache-control")).toBe("private, no-store");
  expect(await answer.text()).toBe("");
  if (!isForeign) expect(browser.cookies.has(ATTEMPT)).toBe(false);
  expect(recordUsageEvent).not.toHaveBeenCalled();
  if (reason !== "") expectEvent({ action: "sign_in_refusal", reason });
}
const expectNothingStored = async () => {
  expect(await db.$count(sessions)).toBe(0);
  expect(await db.$count(ownerProfile)).toBe(0);
  expect(await statusOfInstance()).toBe("unconfigured");
};

describe("the start", () => {
  test("goes to GitHub with state and PKCE, and ties both to the browser for 10 minutes", async () => {
    const browser = new Browser();

    const answer = await browser.get(startRoute, `${START}?next=https://evil.test&state=mine`);

    const address = new URL(locationOf(answer));
    const [state, verifier] = browser.cookies.get(ATTEMPT)?.split(".") ?? [];
    expect(address.origin + address.pathname).toBe(`${fake.urls.web}/login/oauth/authorize`);
    expect(Object.fromEntries(address.searchParams)).toEqual({
      client_id: fake.credentials.clientId,
      redirect_uri: `${APP_URL}${CALLBACK}`,
      state,
      code_challenge: expect.stringMatching(/^[\w-]{43}$/) as unknown,
      code_challenge_method: "S256",
    });
    expect(address.href).not.toContain(verifier);
    expect(answer.headers.getSetCookie()).toEqual([
      `${ATTEMPT}=${state}.${verifier}; HttpOnly; SameSite=Lax; Path=/; Max-Age=600; Secure`,
    ]);
    expect(answer.headers.get("cache-control")).toBe("private, no-store");
    await expectNothingStored();
  });

  test("every attempt has new values", async () => {
    const [first, second] = [new Browser(), new Browser()];
    await Promise.all([first.begin(), second.begin()]);

    const parts = [first, second].flatMap(({ cookies }) => cookies.get(ATTEMPT)?.split("."));
    expect(new Set(parts).size).toBe(4);
  });

  test("a failure goes to the sign-in page, because the contract has no 500", async () => {
    const digest = vi.spyOn(crypto.subtle, "digest").mockRejectedValue(new Error("no hash"));
    const answer = await new Browser().get(startRoute, START);
    digest.mockRestore();

    await expectContractResponse(answer, { method: "GET", path: START, status: 303 });
    expect(locationOf(answer)).toBe(FAILED);
    expect(lines).toEqual([expect.objectContaining({ level: "error", status: 303 })]);
  });
});

describe("the owner", () => {
  test("owner gets a session", async () => {
    const browser = new Browser();

    const answer = await browser.signIn();

    await expectContractResponse(answer, { method: "GET", path: CALLBACK, status: 303 });
    expect(locationOf(answer)).toBe("/onboarding");
    expect(answer.headers.getSetCookie()).toEqual(browser.cookiesOfSuccess);
    expect(answer.headers.get("cache-control")).toBe("private, no-store");
    expect(await browser.status()).toBe(204);
    expect(await db.select().from(ownerProfile)).toEqual([
      {
        onlyRow: true,
        githubUserId: OWNER.id,
        login: OWNER.login,
        displayName: null,
        avatarUrl: `https://avatars.githubusercontent.com/u/${OWNER.id}?v=4`,
      },
    ]);
    expect(revocations()).toEqual([204]);
    expect(requestsTo("user")).toBe(1);
  });

  test("a renamed owner gets a session", async () => {
    await new Browser().signIn();
    fake.control.load({ accounts: [{ ...OWNER, login: "new-name", name: "New Name" }] });
    const browser = new Browser();

    await browser.signIn();

    expect(await browser.status()).toBe(204);
    expect(await db.select().from(ownerProfile)).toMatchObject([
      { githubUserId: OWNER.id, login: "new-name", displayName: "New Name" },
    ]);
  });

  test("a strange name or picture is left out and does not stop the sign-in", async () => {
    answerInstead("user", { ...OWNER, name: "a\u0000b", avatar_url: "https://evil.test/a.png" });
    const browser = new Browser();

    await browser.signIn();

    expect(await browser.status()).toBe(204);
    expect(await db.select().from(ownerProfile)).toMatchObject([
      { displayName: null, avatarUrl: null },
    ]);
  });

  test("the first sign-in sets the status to onboarding", async () => {
    expect(await statusOfInstance()).toBe("unconfigured");
    await new Browser().signIn();
    expect(await statusOfInstance()).toBe("onboarding");

    expect(locationOf(await new Browser().signIn())).toBe("/onboarding");
    expect(await statusOfInstance()).toBe("onboarding");
  });

  test("after an import the owner lands on the overview, and the status stays", async () => {
    await db.update(instanceState).set({ status: "active" });

    expect(locationOf(await new Browser().signIn())).toBe("/");
    expect(await statusOfInstance()).toBe("active");
  });

  test("two first sign-ins at the same time both work", async () => {
    const browsers = [new Browser(), new Browser()];

    await Promise.all(browsers.map((browser) => browser.signIn()));

    expect(await Promise.all(browsers.map((browser) => browser.status()))).toEqual([204, 204]);
    expect(await statusOfInstance()).toBe("onboarding");
  });

  test("a sign-in stores one session_started without fields", async () => {
    await new Browser().signIn();

    expect(await db.select().from(usageEvents)).toMatchObject([
      { event: "session_started", appId: null, fields: {} },
    ]);
    expect(recordUsageEvent).toHaveBeenCalledOnce();
  });

  test("an event that fails changes neither the answer nor its cookies", async () => {
    await database.owner.execute(sql`alter table usage_events add constraint stop check (false)`);
    const browser = new Browser();

    const answer = await browser.signIn();

    expect([answer.status, locationOf(answer)]).toEqual([303, "/onboarding"]);
    expect(answer.headers.getSetCookie()).toEqual(browser.cookiesOfSuccess);
    expect(await browser.status()).toBe(204);
    expect(await db.$count(usageEvents)).toBe(0);
    await expect(vi.mocked(recordUsageEvent).mock.results[0]?.value).resolves.toBe(false);
  });

  test("each sign-in gives a new token and ends the previous session of this browser only", async () => {
    const [browser, other] = [new Browser(), new Browser()];
    await browser.signIn();
    await other.signIn();
    const first = browser.token;

    await browser.signIn();

    expect(browser.token).not.toBe(first);
    const hashes = (await db.select().from(sessions)).map(({ tokenHash }) => tokenHash);
    expect(hashes.toSorted()).toEqual(
      [browser, other].map(({ token }) => hashSessionToken(token ?? "")).toSorted(),
    );
  });

  test("the sessions of the owner before end when OWNER_GITHUB_ID names another account", async () => {
    const [before, after] = [new Browser(), new Browser()];
    await before.signIn();
    vi.stubEnv("OWNER_GITHUB_ID", String(VISITOR.id));
    fake.control.signIn({ login: VISITOR.login });

    await after.signIn();

    expect([await before.status(), await after.status()]).toEqual([401, 204]);
    vi.stubEnv("OWNER_GITHUB_ID", String(OWNER.id));
    expect([await before.status(), await after.status()]).toEqual([401, 401]);
  });

  test("with http://localhost the cookies have neither prefix nor Secure", async () => {
    useOrigin("http://localhost:3000");
    const browser = new Browser();
    const started = await browser.get(startRoute, START);
    const back = await fetch(locationOf(started), { redirect: "manual" });

    const answer = await browser.finish(new URL(locationOf(back)));

    expect(locationOf(answer)).toBe("/onboarding");
    const [sent] = started.headers.getSetCookie();
    expect(sent).toMatch(/^devboard_sign_in=[^;]+; HttpOnly; SameSite=Lax; Path=\/; Max-Age=600$/);
    expect(answer.headers.getSetCookie()).toEqual([
      "devboard_sign_in=; HttpOnly; SameSite=Lax; Path=/; Max-Age=0",
      expect.stringMatching(
        /^devboard_session=[\w-]{43}; HttpOnly; SameSite=Lax; Path=\/; Max-Age=2592000$/,
      ),
      "devboard_signed_out=; HttpOnly; SameSite=Lax; Path=/; Max-Age=0",
    ]);
  });

  test("a session cannot be created for an account that nobody has checked", () => {
    expectTypeOf<OwnerAccount>().not.toExtend<Parameters<typeof createSession>[1]>();
  });
});

describe("another account", () => {
  test("another ID gets none, also with the owner's old login", async () => {
    // Somebody took the name that the owner had. The owner has another one now.
    fake.control.load({
      accounts: [
        { ...OWNER, login: "owner-now" },
        { ...VISITOR, login: OWNER.login },
      ],
    });
    fake.control.signIn({ login: OWNER.login });
    const browser = new Browser();

    const answer = await browser.signIn();

    await expectContractResponse(answer, { method: "GET", path: CALLBACK, status: 303 });
    expect(locationOf(answer)).toBe("/access-denied");
    expect(answer.headers.getSetCookie()).toEqual([
      `${ATTEMPT}=; HttpOnly; SameSite=Lax; Path=/; Max-Age=0; Secure`,
      expect.stringMatching(
        /^__Host-devboard_refused=[\w-]+; HttpOnly; SameSite=Lax; Path=\/; Max-Age=60; Secure$/,
      ),
    ]);
    expect(await browser.status()).toBe(401);
    expect(recordUsageEvent).not.toHaveBeenCalled();
    expect(revocations()).toEqual([204]);
    await expectNothingStored();
  });

  test("learns its own name and nothing about the owner", async () => {
    await new Browser().signIn();
    const profile = await db.select().from(ownerProfile);
    fake.control.signIn({ login: VISITOR.login });
    const browser = new Browser();

    const answer = await browser.signIn();

    const value = browser.cookies.get("__Host-devboard_refused") ?? "";
    expect(readRefusedAccount(`__Host-devboard_refused=${value}`, APP_URL)).toEqual({
      login: VISITOR.login,
      avatarUrl: `https://avatars.githubusercontent.com/u/${VISITOR.id}?v=4`,
    });
    const seen = `${Buffer.from(value, "base64url").toString()} ${JSON.stringify([...answer.headers])}`;
    expect(seen).not.toContain(OWNER.login);
    expect(seen).not.toContain(String(OWNER.id));
    expect(await db.select().from(ownerProfile)).toEqual(profile);
    expect(await db.$count(sessions)).toBe(1);
  });

  test("the answer is the same before and after the owner has signed in", async () => {
    fake.control.signIn({ login: VISITOR.login });
    const headersOf = async () => JSON.stringify([...(await new Browser().signIn()).headers]);
    const before = await headersOf();
    fake.control.signIn({ login: OWNER.login });
    await new Browser().signIn();
    fake.control.signIn({ login: VISITOR.login });

    expect(await headersOf()).toBe(before);
  });
});

describe("a broken callback", () => {
  const broken: [string, string, (address: URL, browser: Browser) => void | Promise<void>][] = [
    ["no state", "invalid_state", ({ searchParams }) => searchParams.delete("state")],
    ["a wrong state", "invalid_state", ({ searchParams }) => searchParams.set("state", "x")],
    [
      "the state twice",
      "invalid_state",
      ({ searchParams }) => searchParams.append("state", searchParams.get("state") ?? ""),
    ],
    [
      "an over-long state",
      "invalid_state",
      ({ searchParams }) => searchParams.set("state", "x".repeat(5_000)),
    ],
    [
      "no cookie of the attempt, as in another browser or after 10 minutes",
      "missing_verifier",
      (_address, { cookies }) => void cookies.clear(),
    ],
    [
      "the attempt of another browser",
      "invalid_state",
      async (_address, browser) => {
        await browser.begin();
      },
    ],
    [
      "a cookie of an attempt without its verifier",
      "missing_verifier",
      ({ searchParams }, { cookies }) => void cookies.set(ATTEMPT, searchParams.get("state") ?? ""),
    ],
    [
      "another verifier",
      "github_error",
      ({ searchParams }, { cookies }) =>
        void cookies.set(ATTEMPT, `${searchParams.get("state")}.${"v".repeat(43)}`),
    ],
    ["no code", "github_error", ({ searchParams }) => searchParams.delete("code")],
    ["an unknown code", "github_error", ({ searchParams }) => searchParams.set("code", "x")],
    ["two codes", "github_error", ({ searchParams }) => searchParams.append("code", "x")],
    [
      "an over-long code",
      "github_error",
      ({ searchParams }) => searchParams.set("code", "x".repeat(5_000)),
    ],
    [
      "an error beside the code",
      "github_error",
      ({ searchParams }) => searchParams.append("error", "access_denied"),
    ],
    [
      "a code that GitHub gave more than 10 minutes ago",
      "github_error",
      () => void fake.control.advanceClock({ ms: 600_001 }),
    ],
  ];

  test.each(broken)("%s", async (_case, reason, damage) => {
    const browser = new Browser();
    const address = await browser.begin();
    await damage(address, browser);

    const answer = await browser.finish(address);

    await expectFailed(answer, browser, reason);
    await expectNothingStored();
    expect(requestsTo("user")).toBe(0);
  });

  test("a refusal by GitHub: its texts go nowhere", async () => {
    fake.control.signIn({ decision: "deny" });
    const browser = new Browser();
    const address = await browser.begin();
    expect(address.searchParams.get("error")).toBe("access_denied");
    address.searchParams.set("error_description", "marker-description");

    await expectFailed(await browser.finish(address), browser, "github_error");
    expect(JSON.stringify(lines)).not.toMatch(/marker-description|access_denied/);
    expect(requestsTo("token_exchange")).toBe(0);
  });

  test("the same callback again: refused, and the session of the first one stays", async () => {
    const browser = new Browser();
    const address = await browser.begin();
    const attempt = browser.cookies.get(ATTEMPT) ?? "";
    await browser.finish(address);
    recordSecurityEvent.mockClear();
    vi.mocked(recordUsageEvent).mockClear();

    await expectFailed(await browser.finish(address), browser, "missing_verifier");
    // Also when the browser has kept the cookie, because GitHub takes a code once.
    browser.cookies.set(ATTEMPT, attempt);
    recordSecurityEvent.mockClear();
    await expectFailed(await browser.finish(address), browser, "github_error");

    expect(await browser.status()).toBe(204);
    expect(await db.$count(sessions)).toBe(1);
  });

  test("the same callback twice at the same time gives one session", async () => {
    const browser = new Browser();
    const address = await browser.begin();

    const answers = await Promise.all([browser.finish(address), browser.finish(address)]);

    expect(answers.map(locationOf).toSorted()).toEqual(["/onboarding", FAILED]);
    expect(await db.$count(sessions)).toBe(1);
  });

  test("further parameters change nothing, and no address in them is used", async () => {
    const browser = new Browser();
    const address = await browser.begin();
    for (const name of ["next", "redirect_uri", "returnTo", "iss", "installation_id"]) {
      address.searchParams.append(name, "https://evil.test/");
      address.searchParams.append(name, "//evil.test");
    }

    const answer = await browser.finish(address);

    expect(locationOf(answer)).toBe("/onboarding");
    expect(JSON.stringify([...answer.headers])).not.toContain("evil");
  });

  test("markers in repeated, unknown and over-long parameters reach no log, event or answer", async () => {
    const marker = "marker-raw-query";
    const queries = [
      `state=${marker}&state=${marker}`,
      `${marker}=${marker}&code=${marker}`,
      `state=${marker.repeat(300)}&code=${marker}&error=${marker}`,
    ];
    const seen: unknown[] = [];
    for (const query of queries) {
      const browser = new Browser();
      await browser.begin();
      const answer = await browser.get(callbackRoute, `${CALLBACK}?${query}`);
      seen.push([...answer.headers], await answer.text());
    }

    expect(seen).toHaveLength(6);
    expect(JSON.stringify([seen, lines, recordSecurityEvent.mock.calls])).not.toContain(marker);
  });
});

describe("a broken answer of GitHub", () => {
  const token = { access_token: `ghu_${TOKEN_MARKER}0`, token_type: "bearer" };

  test.each<[string, () => unknown]>([
    ["an error with status 200", () => answerInstead("token_exchange", { error: "bad" })],
    ["500", () => answerInstead("token_exchange", token, 500)],
    [
      "a redirect",
      () => answerInstead("token_exchange", "", 302, { location: "https://evil.test/" }),
    ],
    [
      "no JSON",
      () => answerInstead("token_exchange", "<html>", 200, { "content-type": "application/json" }),
    ],
    ["a list", () => answerInstead("token_exchange", [token])],
    [
      "a token that is a number",
      () => answerInstead("token_exchange", { ...token, access_token: 1 }),
    ],
    ["more than 10 MiB", () => answerInstead("token_exchange", { x: "x".repeat(11 * 1_024 ** 2) })],
    [
      "a lost connection",
      () =>
        fake.control.addFault({
          match: { kind: "token_exchange" },
          effect: { type: "disconnect" },
        }),
    ],
  ])("the exchange gives %s", async (_case, damage) => {
    damage();
    const browser = new Browser();

    await expectFailed(await browser.signIn(), browser, "github_error");
    await expectNothingStored();
    expect(requestsTo("user")).toBe(0);
  });

  test("the exchange gives another type of token: refused, and the token is revoked", async () => {
    answerInstead("token_exchange", { ...token, token_type: "mac" });
    const browser = new Browser();

    await expectFailed(await browser.signIn(), browser, "github_error");
    expect(requestsTo("user")).toBe(0);
    expect(requestsTo("user_token_revocation")).toBe(1);
  });

  test.each<[string, unknown, number?]>([
    ["no ID", { login: OWNER.login }],
    ["an ID that is a text", { ...OWNER, id: String(OWNER.id) }],
    ["an ID that is too large", { ...OWNER, id: 2 ** 53 }],
    ["a huge ID", { ...OWNER, id: 1e30 }],
    ["an ID with a fraction", { ...OWNER, id: OWNER.id + 0.5 }],
    ["an ID below 1", { ...OWNER, id: -OWNER.id }],
    ["a list with the ID", { ...OWNER, id: [OWNER.id] }],
    ["no login", { id: OWNER.id }],
    ["markup in the login", { ...OWNER, login: "<b>x</b>" }],
    ["null", null],
    ["a text that is no JSON", "x"],
    ["the right body with status 403", OWNER, 403],
    ["more than 10 MiB", { ...OWNER, x: "x".repeat(11 * 1_024 ** 2) }],
  ])("the account has %s: refused, and the token is revoked", async (_case, body, status) => {
    answerInstead("user", body, status);
    const browser = new Browser();

    await expectFailed(await browser.signIn(), browser, "github_error");
    await expectNothingStored();
    expect(revocations()).toEqual([204]);
  });

  test("a redirect of the account request is not followed", async () => {
    answerInstead("user", "", 302, { location: `${fake.urls.api}/user?again` });
    const browser = new Browser();

    await expectFailed(await browser.signIn(), browser, "github_error");
    expect([requestsTo("user"), revocations()]).toEqual([1, [204]]);
  });

  test("the exchange takes too long", async () => {
    const browser = new Browser();

    const answer = await finishDuringHang(fake, "token_exchange", browser);

    await expectFailed(answer, browser, "github_timeout");
    await expectNothingStored();
  });

  test("the account takes too long: refused, and the token is revoked", async () => {
    const browser = new Browser();

    const answer = await finishDuringHang(fake, "user", browser);

    await expectFailed(answer, browser, "github_timeout");
    expect(revocations()).toEqual([204]);
  });

  test("the revocation takes too long: logged, and the sign-in succeeds", async () => {
    const browser = new Browser();

    const answer = await finishDuringHang(fake, "user_token_revocation", browser);

    expect(locationOf(answer)).toBe("/onboarding");
    expect(lines).toContainEqual(expect.objectContaining({ level: "warn", code: "timeout" }));
  });
});

describe("the user token", () => {
  test("a failed revocation is logged and sign-in succeeds", async () => {
    answerInstead("user_token_revocation", { message: "marker-text" }, 500);
    const browser = new Browser();

    await browser.signIn();

    expect(await browser.status()).toBe(204);
    expect(lines).toContainEqual(
      expect.objectContaining({ level: "warn", code: "refused", status: 500 }),
    );
    expect(JSON.stringify(lines)).not.toContain("marker-text");
    await expectSecretsNowhere([]);
  });

  /** Searches every table, every log line and every event, and what else is given. */
  async function expectSecretsNowhere(further: readonly unknown[], ...secrets: string[]) {
    const contents = await readEveryTable(database.owner);
    const text = JSON.stringify([
      contents,
      lines,
      recordSecurityEvent.mock.calls,
      vi.mocked(recordUsageEvent).mock.calls.map(([, recorded]) => recorded),
      further,
    ]);
    // The search works: it finds what must be there.
    expect(text).toContain(OWNER.login);
    for (const secret of [TOKEN_MARKER, fake.credentials.clientSecret, ...secrets]) {
      expect(text).not.toContain(secret);
    }
  }

  const ends: [string, () => void][] = [
    ["a success", () => {}],
    ["another account", () => fake.control.signIn({ login: VISITOR.login })],
    ["a failed account request", () => answerInstead("user", { message: "x" }, 500)],
    ["a refused revocation", () => answerInstead("user_token_revocation", {}, 422)],
    ["a refused exchange", () => answerInstead("token_exchange", { error: "x" })],
  ];
  test.each(ends)("no table holds the token, and no log or answer: %s", async (_case, prepare) => {
    // So that there is something to find, also after a refusal.
    await new Browser().signIn();
    prepare();
    const browser = new Browser();
    const address = await browser.begin();
    const [state = "", verifier = ""] = browser.cookies.get(ATTEMPT)?.split(".") ?? [];

    const answer = await browser.finish(address);

    const code = address.searchParams.get("code") ?? "";
    expect([state, verifier, code].every((secret) => secret.length >= 20)).toBe(true);
    await expectSecretsNowhere([[...answer.headers], await answer.text()], state, verifier, code);
  });

  test("is revoked before the database is asked, so also when that fails", async () => {
    const broken = openDatabase("web", {
      environment: "test",
      databaseUrl: "postgres://nobody@127.0.0.1:1/none",
    });
    getWebDatabase.mockReturnValue(broken);
    const browser = new Browser();

    const answer = await browser.signIn();
    await broken.$client.end();

    await expectFailed(answer, browser);
    expect(revocations()).toEqual([204]);
    expect(recordSecurityEvent).not.toHaveBeenCalled();
    expect(lines).toContainEqual(expect.objectContaining({ level: "error", status: 303 }));
  });

  test("a sign-in that cannot be stored changes nothing", async () => {
    await database.owner.execute(sql`alter table instance_state add constraint stop
      check (status <> 'onboarding')`);
    const browser = new Browser();

    await expectFailed(await browser.signIn(), browser);
    await expectNothingStored();
  });
});

test("a success and a refusal each record one security event without a login", async () => {
  await new Browser().signIn();
  expectEvent({ action: "sign_in_success" });

  recordSecurityEvent.mockClear();
  fake.control.signIn({ login: VISITOR.login });
  await new Browser().signIn();
  expectEvent({ action: "sign_in_refusal", reason: "other_account" });
});

test.each([
  ["start", START, startRoute],
  ["callback", CALLBACK, callbackRoute],
])(
  "the 11th request to the %s in a minute gets 429, and the attempt stays",
  async (_name, path, route) => {
    const headers = newClient();
    const send = () => route(new Request(new URL(path, APP_URL), { headers }), context);
    for (let count = 0; count < 10; count += 1) expect((await send()).status).toBe(303);

    const answer = await send();

    await expectContractResponse(answer, { method: "GET", path, status: 429 });
    expect(answer.headers.get("retry-after")).toMatch(/^\d+$/);
    expect(answer.headers.get("cache-control")).toBe("private, no-store");
    expect(answer.headers.getSetCookie()).toEqual([]);
  },
);

describe("at the same time as the deletion of all data", () => {
  test("a sign-in that has the lock first leaves nothing after a deletion", async () => {
    const browser = new Browser();
    const address = await browser.begin();

    const { writer, tablesWithRows } = await writerFirst(database, sessions, () =>
      browser.finish(address),
    );

    expect(writer.status).toBe("fulfilled");
    expect(tablesWithRows).toEqual([]);
    expect(await statusOfInstance()).toBe("unconfigured");
    expect(await browser.status()).toBe(401);
  });

  test("a sign-in that finishes after the deletion is a new one, and nothing from before is back", async () => {
    const browser = new Browser();
    await browser.signIn();
    await db.update(instanceState).set({ status: "active", includeForks: true });
    const address = await browser.begin();

    const { writer, tablesWithRows } = await deletionFirst(database, () => browser.finish(address));

    if (writer.status === "rejected") throw writer.reason;
    expect(locationOf(writer.value)).toBe("/onboarding");
    expect(tablesWithRows).toEqual(["owner_profile", "sessions", "usage_events"]);
    expect(await db.select().from(instanceState)).toMatchObject([
      { status: "onboarding", dataGeneration: 1, includeForks: false },
    ]);
    expect(await db.$count(sessions)).toBe(1);
    expect(await browser.status()).toBe(204);
  });

  test("a deletion between the sign-in and its event drops the event, also after a new sign-in", async () => {
    const later = new Browser();
    vi.mocked(signInWithLock).mockImplementationOnce(async (...work) => {
      const result = await signInWithLock(...work); // The real one, because this one counts once.
      await deleteWithLock(db, deleteEverything);
      // The state is `onboarding` again, so only the generation tells the two apart.
      await later.signIn();
      return result;
    });
    const browser = new Browser();

    expect((await browser.signIn()).status).toBe(303);

    const stored = vi
      .mocked(recordUsageEvent)
      .mock.settledResults.map(({ value }) => value as unknown);
    expect(stored).toEqual([true, false]);
    expect(await db.$count(usageEvents)).toBe(1);
    expect([await browser.status(), await later.status()]).toEqual([401, 204]);
  });

  test("two first sign-ins and a deletion end without a deadlock", async () => {
    const [first, second] = [new Browser(), new Browser()];
    const [firstAddress, secondAddress] = [await first.begin(), await second.begin()];

    const { writer } = await writerFirst(database, sessions, async () => {
      const answers = [first.finish(firstAddress), second.finish(secondAddress)];
      return (await Promise.all(answers)).map(locationOf);
    });

    expect(writer).toEqual({ status: "fulfilled", value: ["/onboarding", "/onboarding"] });
    expect(["unconfigured", "onboarding"]).toContain(await statusOfInstance());
  });
});
