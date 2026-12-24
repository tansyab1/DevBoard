import { afterAll, beforeAll, beforeEach, describe, expect, test, vi } from "vitest";
import { GET as callbackRoute } from "@/app/auth/github/callback/route";
import { GET as startRoute } from "@/app/auth/github/start/route";
import type * as ConfigModule from "@/platform/config";
import type * as DatabaseModule from "@/platform/db";
import type { Database } from "@/platform/db";
import { sessions } from "@/platform/db/schema";
import { expectContractResponse } from "@/tests/helpers/contract";
import { OWNER } from "@/tools/fake-github/app";
import { startFakeGithub, type FakeGithub } from "@/tools/fake-github/server";
import { setupPostgres, type TestDatabase } from "./support/postgres";
import { ATTEMPT, Browser, CALLBACK, locationOf, START } from "./support/sign-in";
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

/** What browsers send when a person opens a page. GitHub sends the browser back from its own site. */
const PAGE = { "Sec-Fetch-Mode": "navigate", "Sec-Fetch-Dest": "document" };
const CLICK = { ...PAGE, "Sec-Fetch-Site": "same-origin", "Sec-Fetch-User": "?1" };
const BACK_FROM_GITHUB = { ...PAGE, "Sec-Fetch-Site": "cross-site" };
const LIMIT = 10;
const FAILED = "/sign-in?error=sign_in_failed";

const postgres = setupPostgres();
let database: TestDatabase;
let fake: FakeGithub | undefined;

beforeAll(async () => {
  fake = await startFakeGithub();
});
afterAll(() => fake?.close());

beforeEach(async () => {
  if (!fake) throw new Error("The fake GitHub did not start.");
  stubWebSettings();
  vi.stubEnv("OWNER_GITHUB_ID", String(OWNER.id));
  vi.stubEnv("GITHUB_API_URL", fake.urls.api);
  vi.stubEnv("GITHUB_WEB_URL", fake.urls.web);
  vi.stubEnv("GITHUB_CLIENT_ID", fake.credentials.clientId);
  vi.stubEnv("GITHUB_CLIENT_SECRET", fake.credentials.clientSecret);
  fake.control.reset();
  fake.control.updateApp({ callbackUrls: [`${APP_URL}${CALLBACK}`] });
  captureLog();
  recordSecurityEvent.mockReset();
  database = await postgres.createDatabase();
  getWebDatabase.mockReset().mockReturnValue(database.app);
});

describe("a page of another site cannot use up the sign-ins of the owner's browser", () => {
  const loads: [string, Record<string, string>][] = [
    ["images", { "Sec-Fetch-Mode": "no-cors", "Sec-Fetch-Dest": "image" }],
    ["fetch", { "Sec-Fetch-Mode": "no-cors", "Sec-Fetch-Dest": "empty" }],
    ["frames", { ...PAGE, "Sec-Fetch-Dest": "iframe" }],
    ["prefetches", { ...PAGE, "Sec-Purpose": "prefetch" }],
  ];

  test.each([
    ...loads.map(([name, load]) => [name, START, startRoute, load] as const),
    ["a window that it opens", START, startRoute, PAGE] as const,
    ...loads.map(([name, load]) => [name, CALLBACK, callbackRoute, load] as const),
  ])("with %s of %s", async (_name, path, route, load) => {
    const client = newClient();
    const browser = new Browser();
    const address = await browser.begin();
    const attempt = browser.cookies.get(ATTEMPT);
    getWebDatabase.mockClear();

    for (let count = 0; count <= LIMIT; count += 1) {
      const headers = { "Sec-Fetch-Site": "cross-site", ...load, ...client };
      const answer = await browser.get(route, path, headers);
      await expectContractResponse(answer, { method: "GET", path, status: 303 });
      expect(locationOf(answer)).toBe("/sign-in");
      expect(answer.headers.getSetCookie()).toEqual([]);
    }

    expect(getWebDatabase).not.toHaveBeenCalled();
    expect(recordSecurityEvent).not.toHaveBeenCalled();
    expect(browser.cookies.get(ATTEMPT)).toBe(attempt);
    const finish = await browser.get(callbackRoute, `${CALLBACK}${address.search}`, {
      ...BACK_FROM_GITHUB,
      ...client,
    });
    expect(locationOf(finish)).toBe("/onboarding");
    expect(await browser.status()).toBe(204);
  });
});

describe("an answer that belongs to another attempt", () => {
  const finish = (browser: Browser, search: string) =>
    browser.get(callbackRoute, `${CALLBACK}${search}`, BACK_FROM_GITHUB);

  test("two tabs: the older one fails, and the newer one still signs in", async () => {
    const browser = new Browser();
    const older = await browser.begin();
    const newer = await browser.begin();

    expect(locationOf(await finish(browser, older.search))).toBe(FAILED);
    expect(locationOf(await finish(browser, newer.search))).toBe("/onboarding");
    expect(await database.app.$count(sessions)).toBe(1);
  });

  test("a stranger's code and state are refused each time, and the owner's own answer still counts", async () => {
    const [stranger, owner] = [new Browser(), new Browser()];
    const foreign = await stranger.begin();
    const own = await owner.begin();
    const attempt = owner.cookies.get(ATTEMPT);
    const mixed = new URLSearchParams(foreign.search);
    mixed.set("state", "x".repeat(43));

    for (const search of [foreign.search, `?${mixed}`, "?x", foreign.search]) {
      expect(locationOf(await finish(owner, search))).toBe(FAILED);
      expect(owner.cookies.get(ATTEMPT)).toBe(attempt);
    }
    expect(fake?.control.requests({ kind: "token_exchange" })).toEqual([]);
    expect(await database.app.$count(sessions)).toBe(0);
    expect(locationOf(await finish(owner, own.search))).toBe("/onboarding");
  });

  test("an answer with the right state ends the attempt, also when it fails, so a state counts once", async () => {
    const browser = new Browser();
    const address = await browser.begin();
    const wrong = new URLSearchParams(address.search);
    wrong.set("code", "x");

    expect(locationOf(await finish(browser, `?${wrong}`))).toBe(FAILED);
    expect(browser.cookies.has(ATTEMPT)).toBe(false);
    expect(locationOf(await finish(browser, address.search))).toBe(FAILED);
    expect(await database.app.$count(sessions)).toBe(0);
  });
});

test.each([
  ["from our own page", CLICK],
  ["with a typed address", { ...CLICK, "Sec-Fetch-Site": "none" }],
  ["in a browser without these headers", {}],
])("the owner signs in %s", async (_case, headers) => {
  const browser = new Browser();
  const started = await browser.get(startRoute, START, headers);
  const agreed = await fetch(locationOf(started), { redirect: "manual" });
  const { search } = new URL(locationOf(agreed));
  const back = "Sec-Fetch-Mode" in headers ? BACK_FROM_GITHUB : {};

  const answer = await browser.get(callbackRoute, `${CALLBACK}${search}`, back);

  expect(locationOf(answer)).toBe("/onboarding");
  expect(await database.app.$count(sessions)).toBe(1);
});
