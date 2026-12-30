import { createPrivateKey } from "node:crypto";
import { inspect } from "node:util";
import { afterEach, beforeEach, describe, expect, test } from "vitest";
import type { Database } from "@/platform/db";
import type { githubConnection } from "@/platform/db/schema";
import { createOutboundFetch, OutboundError, type OutboundFetch } from "@/platform/http/outbound";
import { createLogger } from "@/platform/logging";
import { INSTALLATION_ID } from "@/tools/fake-github/app";
import { TOKEN_MARKER } from "@/tools/fake-github/auth";
import { startFakeGithub, type FakeGithub } from "@/tools/fake-github/server";
import { APP_PERMISSIONS } from "@/tools/github-app/app-manifest";
import {
  createInstallationTokens,
  hasOnlyReadPermissions,
  READ_PERMISSIONS,
  TokenError,
  type InstallationTokens,
} from "./tokens";

type Connection = Pick<typeof githubConnection.$inferSelect, "installationId" | "status">;

const MINUTE = 60_000;
const CREATED = 201;
const CONNECTED: Connection = { installationId: INSTALLATION_ID, status: "connected" };
/** A token in an answer that must be refused. */
const REFUSED_TOKEN = "ghs_marker_refused_token";

let fake: FakeGithub;
let connection: Connection | undefined;
let passed: number;
/** The bodies and credentials of all requests that left. */
let sent: { readonly body: unknown; readonly authorization: string | null }[];
let tokens: InstallationTokens;
/** Runs before each read of the stored connection. */
let onRead: () => void;

/** Stands for the one row of `github_connection`. The integration test reads the real one. */
const database = {
  select: () => ({
    from: () => {
      onRead();
      return Promise.resolve(
        connection ? [{ id: connection.installationId, status: connection.status }] : [],
      );
    },
  }),
} as unknown as Pick<Database, "select">;

function createTokens(change: (send: OutboundFetch) => OutboundFetch = (send) => send) {
  const outbound = createOutboundFetch({
    environment: "test",
    githubApiUrl: fake.urls.api,
    githubWebUrl: fake.urls.web,
  });
  const recorded: OutboundFetch = (url, init) => {
    const authorization = new Headers(init?.headers).get("authorization");
    const body: unknown = typeof init?.body === "string" ? JSON.parse(init.body) : null;
    sent.push({ body, authorization });
    return outbound(url, init);
  };
  return createInstallationTokens({
    config: { githubAppId: Number(fake.credentials.appId), githubApiUrl: fake.urls.api },
    appKey: createPrivateKey(fake.credentials.privateKey),
    database,
    fetch: change(recorded),
    now: () => Date.now() + passed,
  });
}

beforeEach(async () => {
  fake = await startFakeGithub();
  connection = CONNECTED;
  passed = 0;
  sent = [];
  onRead = () => {};
  tokens = createTokens();
});
afterEach(() => fake.close());

function pass(ms: number): void {
  passed += ms;
  fake.control.advanceClock({ ms });
}

const tokenRequests = () => fake.control.requests({ kind: "token" }).length;

/** The JWT of the first request. */
function sentJwt(): string {
  const jwt = sent[0]?.authorization?.replace("Bearer ", "") ?? "";
  expect(jwt).toMatch(/^eyJ/);
  return jwt;
}

/** What GitHub says to a reader with this token. */
const readWith = async (token: string) =>
  (
    await fetch(`${fake.urls.api}/installation/repositories`, {
      headers: { authorization: `Bearer ${token}`, "user-agent": "DevBoard" },
    })
  ).status;

const OTHER_ID = INSTALLATION_ID + 1;
const withInstallation = (installationId: number): Connection => ({ ...CONNECTED, installationId });
const loadBothInstallations = () =>
  fake.control.load({
    installations: [INSTALLATION_ID, OTHER_ID].map((id) => ({ id, account: "demo-owner" })),
  });

/** Tokens whose first answer from GitHub waits for `release`. `asked` ends when that request left. */
function createHeldBack() {
  const asked = Promise.withResolvers<void>();
  const gate = Promise.withResolvers<void>();
  let isFirst = true;
  const heldBack = createTokens((send) => async (url, init) => {
    const isHeld = isFirst;
    isFirst = false;
    const answer = await send(url, init);
    if (isHeld) {
      asked.resolve();
      await gate.promise;
    }
    return answer;
  });
  return { heldBack, asked: asked.promise, release: gate.resolve };
}

const answerOnce = (body: unknown, status = CREATED) =>
  fake.control.addFault({
    match: { kind: "token" },
    effect: { type: "answer", status, body },
    times: 1,
  });

const goodAnswer = (change: Record<string, unknown> = {}) => ({
  token: REFUSED_TOKEN,
  expires_at: new Date(Date.now() + 60 * MINUTE).toISOString(),
  permissions: READ_PERMISSIONS,
  repository_selection: "all",
  ...change,
});

async function refusal(run: Promise<unknown>): Promise<unknown> {
  try {
    await run;
  } catch (error) {
    return error;
  }
  throw new Error("was not refused");
}

/** Everything that a person or a library could print of an error, and our own log line. */
function traces(error: unknown): string {
  const lines: string[] = [];
  createLogger((line) => lines.push(line)).error("no token", {}, error);
  const own = JSON.stringify(error, Object.getOwnPropertyNames(error));
  return [inspect(error, { depth: null, showHidden: true }), own, ...lines].join("\n");
}

describe("a token", () => {
  test("is asked for with the four read permissions, and GitHub accepts it", async () => {
    // Without the list in the request, the token would get everything that the App may do.
    fake.control.updateInstallation({
      id: INSTALLATION_ID,
      permissions: { ...APP_PERMISSIONS, contents: "write", administration: "write" },
    });

    const token = await tokens.get();

    expect(sent).toMatchObject([
      {
        body: {
          permissions: {
            metadata: "read",
            contents: "read",
            issues: "read",
            pull_requests: "read",
          },
        },
      },
    ]);
    expect(await readWith(token)).toBe(200);
  });

  test("a token is renewed before it ends", async () => {
    const first = await tokens.get();
    pass(54 * MINUTE);
    expect(await tokens.get()).toBe(first);
    expect(tokenRequests()).toBe(1);

    pass(2 * MINUTE);
    const second = await tokens.get();

    expect(second).not.toBe(first);
    expect(tokenRequests()).toBe(2);
    // The first one still works, so a request that has just left with it does not fail.
    expect(await readWith(first)).toBe(200);
    expect(await readWith(second)).toBe(200);
  });

  test("is requested once when many jobs need it at the same moment", async () => {
    const given = await Promise.all(Array.from({ length: 12 }, () => tokens.get()));

    expect(new Set(given).size).toBe(1);
    expect(tokenRequests()).toBe(1);
  });

  test("belongs to one installation, so a new installation gets a new one", async () => {
    const first = await tokens.get();
    const id = INSTALLATION_ID + 1;
    fake.control.load({ installations: [{ id, account: "demo-owner" }] });
    connection = { ...CONNECTED, installationId: id };

    expect(await tokens.get()).not.toBe(first);
    expect(fake.control.requests({ kind: "token" }).at(-1)?.path).toContain(`/${id}/`);
  });
});

describe("an installation that changes", () => {
  test("while a request is pending: the caller gets a token of the new one", async () => {
    loadBothInstallations();
    const { heldBack, asked, release } = createHeldBack();
    const waiting = heldBack.get();
    await asked;
    connection = withInstallation(OTHER_ID);
    release();
    const token = await waiting;

    const paths = fake.control.requests({ kind: "token" }).map(({ path }) => path);
    expect(paths).toEqual([
      expect.stringContaining(`/${INSTALLATION_ID}/`),
      expect.stringContaining(`/${OTHER_ID}/`),
    ]);
    // Only the token of the new installation still works after the old one is gone.
    fake.control.removeInstallation({ id: INSTALLATION_ID });
    expect(await heldBack.get()).toBe(token);
    expect(await readWith(token)).toBe(200);
  });

  test("a caller never gets the refusal of another installation", async () => {
    loadBothInstallations();
    fake.control.updateInstallation({ id: INSTALLATION_ID, suspended: true });
    const { heldBack, asked, release } = createHeldBack();
    const first = refusal(heldBack.get());
    await asked;
    connection = withInstallation(OTHER_ID);

    // Asked twice, so the second caller shares the request for its own installation.
    const others = Promise.allSettled([heldBack.get(), heldBack.get()]);
    await expect.poll(tokenRequests).toBe(2);
    release();

    expect(await first).toMatchObject({ code: "refused", status: 403 });
    const [one, two] = await others;
    expect(one).toMatchObject({ status: "fulfilled" });
    expect(two).toEqual(one);
    expect(tokenRequests()).toBe(2);
  });

  test("a late answer for the old one pushes no token out of the memory", async () => {
    loadBothInstallations();
    const { heldBack, asked, release } = createHeldBack();
    const first = heldBack.get();
    await asked;
    connection = withInstallation(OTHER_ID);
    const token = await heldBack.get();
    release();

    expect(await first).toBe(token);
    expect(tokenRequests()).toBe(2);
    // Both still live, so both are handed back to be revoked.
    const dropped = await heldBack.drop();
    expect(dropped).toHaveLength(2);
    expect(dropped).toContain(token);
  });

  test("again and again: the caller stops after 3 requests", async () => {
    loadBothInstallations();
    let reads = 0;
    onRead = () => {
      if (++reads > 20) throw new Error("asks without end");
      connection = withInstallation(reads % 2 === 0 ? OTHER_ID : INSTALLATION_ID);
    };
    // Every token is too old at once, so memory cannot answer.
    const old = createTokens((send) => async (url, init) => {
      const answer = await send(url, init);
      pass(61 * MINUTE);
      return answer;
    });
    fake.control.addFault({
      match: { kind: "token" },
      effect: {
        type: "answer",
        status: CREATED,
        body: goodAnswer({ expires_at: new Date(Date.now() + 600 * MINUTE).toISOString() }),
      },
    });

    expect(await refusal(old.get())).toMatchObject({ code: "connection_changed" });
    expect(tokenRequests()).toBe(3);
  });
});

test("a new token is given out after one more read, also when the time jumps", async () => {
  let reads = 0;
  onRead = () => {
    if (++reads > 10) throw new Error("asks without end");
    if (tokenRequests() > 0) pass(56 * MINUTE);
  };

  expect(await tokens.get()).toContain(TOKEN_MARKER);
  expect(tokenRequests()).toBe(1);
  expect(reads).toBe(2);
});

test("a token with a far end is used for an hour only", async () => {
  answerOnce(goodAnswer({ expires_at: "2999-01-01T00:00:00Z" }));
  expect(await tokens.get()).toBe(REFUSED_TOKEN);
  pass(59 * MINUTE);
  expect(await tokens.get()).toBe(REFUSED_TOKEN);

  pass(2 * MINUTE);

  expect(await tokens.get()).toContain(TOKEN_MARKER);
});

describe("drop()", () => {
  test("empties the memory at once and hands back the token", async () => {
    const first = await tokens.get();

    const dropped = tokens.drop();
    const second = await tokens.get();

    expect(second).not.toBe(first);
    expect(await dropped).toEqual([first]);
    // Revoking is left to the caller.
    expect(fake.control.requests({ kind: "token_revocation" })).toEqual([]);
    expect(await tokens.drop()).toEqual([second]);
    expect(await tokens.drop()).toEqual([]);
  });

  test("a request in flight does not refill the memory, and its token is handed back", async () => {
    const { heldBack, asked, release } = createHeldBack();
    const waiting = heldBack.get();
    await asked;

    const dropped = heldBack.drop();
    release();
    const [token = "", ...others] = await dropped;

    expect(others).toEqual([]);
    expect(await readWith(token)).toBe(200);
    // Who waited for it gets another one, because this one is about to be revoked.
    const given = await waiting;
    expect(given).not.toBe(token);
    expect(await heldBack.get()).toBe(given);
    expect(tokenRequests()).toBe(2);
  });

  test("hands back a renewed token too while GitHub still accepts it, and no ended one", async () => {
    const first = await tokens.get();
    pass(56 * MINUTE);
    const second = await tokens.get();
    // The first one ends, and the next renewal forgets it.
    pass(56 * MINUTE);
    const third = await tokens.get();
    expect(await readWith(first)).toBe(401);
    expect(await readWith(second)).toBe(200);

    expect(await tokens.drop()).toEqual([second, third]);
    expect(await tokens.drop()).toEqual([]);
  });

  test("called again during a request, it waits for the same token and names it too", async () => {
    const { heldBack, asked, release } = createHeldBack();
    const waiting = heldBack.get();
    await asked;

    const drops = [heldBack.drop(), heldBack.drop()];
    // This request starts after both, so neither of them gets its token.
    const later = await heldBack.get();
    release();

    const [first = [], second] = await Promise.all(drops);
    expect(first).toHaveLength(1);
    expect(second).toEqual(first);
    expect(first).not.toContain(later);
    expect(await waiting).toBe(later);
    expect(await heldBack.drop()).toEqual([later]);
    expect(tokenRequests()).toBe(2);
  });

  test("hands back an old token that ended by our fast clock only, but get() gives a new one", async () => {
    const first = await tokens.get();
    // Our clock is 40 seconds ahead. With more than a minute, GitHub would refuse the JWT.
    fake.control.advanceClock({ ms: 59.5 * MINUTE });
    passed = 59.5 * MINUTE + 40_000;

    const second = await tokens.get();

    expect(second).not.toBe(first);
    expect(await readWith(first)).toBe(200);
    expect(await tokens.drop()).toEqual([first, second]);
  });

  test("forgets an old token soon after its end", async () => {
    await tokens.get();
    pass(66 * MINUTE);
    const second = await tokens.get();

    expect(await tokens.drop()).toEqual([second]);
  });

  test("each call names the token of a request that began after an earlier call", async () => {
    const gates = [Promise.withResolvers<void>(), Promise.withResolvers<void>()];
    let count = 0;
    const slow = createTokens((send) => async (url, init) => {
      const gate = gates[count++];
      const answer = await send(url, init);
      await gate?.promise;
      return answer;
    });
    const waiting = [slow.get()];
    await expect.poll(() => count).toBe(1);
    const firstDrop = slow.drop();
    waiting.push(slow.get());
    await expect.poll(() => count).toBe(2);

    const whileFirstWaits = slow.drop();
    gates[0]?.resolve();
    const [old = ""] = await firstDrop;
    const afterFirst = slow.drop();
    gates[1]?.resolve();

    const [between = "", ...others] = await afterFirst;
    expect(others).toEqual([]);
    expect(between).not.toBe(old);
    expect(await readWith(between)).toBe(200);
    expect(await whileFirstWaits).toEqual([old, between]);
    for (const given of await Promise.all(waiting)) {
      expect([old, between]).not.toContain(given);
    }
  });

  test("after a deletion nobody gets a token, and none stays in memory", async () => {
    const { heldBack, asked, release } = createHeldBack();
    const waiting = refusal(heldBack.get());
    await asked;
    connection = undefined;

    const dropped = heldBack.drop();
    release();

    expect(await dropped).toHaveLength(1);
    expect(await waiting).toMatchObject({ code: "not_connected" });
    expect(await heldBack.drop()).toEqual([]);
    expect(tokenRequests()).toBe(1);
  });

  test("a caller that read the connection before the deletion asks for nothing", async () => {
    let dropped: Promise<readonly string[]> | undefined;
    onRead = () => {
      onRead = () => {
        connection = undefined;
      };
      dropped = tokens.drop();
    };

    expect(await refusal(tokens.get())).toMatchObject({ code: "not_connected" });
    expect(await dropped).toEqual([]);
    expect(tokenRequests()).toBe(0);
  });

  test("a request in flight that fails hands back nothing, and does not fail drop()", async () => {
    fake.control.updateInstallation({ id: INSTALLATION_ID, suspended: true });
    const { heldBack, asked, release } = createHeldBack();
    const waiting = refusal(heldBack.get());
    await asked;

    const dropped = heldBack.drop();
    release();

    expect(await dropped).toEqual([]);
    expect(await waiting).toMatchObject({ code: "refused" });
  });
});

describe("drop() for a refused token", () => {
  /** A failed expectation must not print a token. */
  const namesOf = (dropped: readonly string[], known: Readonly<Record<string, string>>) =>
    dropped.map((token) => Object.keys(known).find((name) => known[name] === token) ?? "unknown");

  test("the next drop() still hands back the others, once", async () => {
    const replaced = await tokens.get();
    pass(56 * MINUTE);
    const refused = await tokens.get();
    void tokens.drop(refused);
    const inUse = await tokens.get();
    const known = { replaced, refused, inUse };
    expect(new Set(Object.values(known)).size).toBe(3);

    expect(namesOf(await tokens.drop(), known)).toEqual(["replaced", "inUse"]);
    expect(await tokens.drop()).toEqual([]);
  });

  test("a second refused token leaves the first ones as they are", async () => {
    const replaced = await tokens.get();
    pass(56 * MINUTE);
    const known: Record<string, string> = { replaced };
    for (const name of ["first", "second"]) {
      known[name] = await tokens.get();
      await tokens.drop(known[name]);
    }
    expect(namesOf(await tokens.drop(), known)).toEqual(["replaced"]);
  });

  test("a token that has ended meanwhile is not handed back", async () => {
    await tokens.get();
    pass(56 * MINUTE);
    void tokens.drop(await tokens.get());
    pass(10 * MINUTE);
    expect(await tokens.drop()).toEqual([]);
  });

  test("a token whose request ran meanwhile is not given out, and is handed back", async () => {
    const { heldBack, asked, release } = createHeldBack();
    const waiting = heldBack.get();
    await asked;
    const dropped = heldBack.drop("another token");
    release();
    const [late = ""] = await dropped;
    const given = await waiting;
    expect(given === late).toBe(false);
    expect(namesOf(await heldBack.drop(), { late, given })).toEqual(["late", "given"]);
  });

  test("a deletion during that request takes its token, and leaves none behind", async () => {
    const { heldBack, asked, release } = createHeldBack();
    const waiting = refusal(heldBack.get());
    await asked;
    void heldBack.drop("another token");
    const deletion = heldBack.drop();
    connection = undefined;
    release();
    expect(await deletion).toHaveLength(1);
    expect(await waiting).toMatchObject({ code: "not_connected" });
    expect(await heldBack.drop()).toEqual([]);
  });
});

describe("too many permissions", () => {
  test.each([
    ["write", { ...APP_PERMISSIONS, contents: "write" }],
    ["admin", { ...APP_PERMISSIONS, issues: "admin" }],
    ["one more permission", { ...APP_PERMISSIONS, actions: "read" }],
    ["one permission less", { metadata: "read", contents: "read", issues: "read" }],
  ])("a write permission discards the token: %s", async (_name, permissions) => {
    answerOnce(goodAnswer({ permissions }));

    const error = await refusal(tokens.get());

    expect(error).toBeInstanceOf(TokenError);
    expect(error).toMatchObject({ code: "wrong_permissions" });
    expect(traces(error)).not.toContain(REFUSED_TOKEN);
    // Nothing of it stays in memory: the next caller asks GitHub again.
    expect(await tokens.get()).toContain(TOKEN_MARKER);
    expect(tokenRequests()).toBe(2);
  });

  test("the rule is the list of the registered App, in any order", () => {
    expect(READ_PERMISSIONS).toEqual(APP_PERMISSIONS);
    const reversed = Object.fromEntries(Object.entries(APP_PERMISSIONS).reverse());
    expect(hasOnlyReadPermissions(reversed)).toBe(true);
    for (const wrong of [undefined, null, "read", [], {}, { ...APP_PERMISSIONS, x: "read" }]) {
      expect(hasOnlyReadPermissions(wrong)).toBe(false);
    }
  });

  test("the stored status stops new tokens and the one in memory, and no request leaves", async () => {
    const first = await tokens.get();
    connection = { ...CONNECTED, status: "excess_permissions" };

    expect(await refusal(tokens.get())).toMatchObject({ code: "excess_permissions" });
    expect(await refusal(createTokens().get())).toMatchObject({ code: "excess_permissions" });
    expect(tokenRequests()).toBe(1);

    connection = CONNECTED;
    expect(await tokens.get()).toBe(first);
  });

  test("a status that changes while GitHub answers stops the token too", async () => {
    const late = createTokens((send) => async (url, init) => {
      const answer = await send(url, init);
      connection = { ...CONNECTED, status: "excess_permissions" };
      return answer;
    });

    expect(await refusal(late.get())).toMatchObject({ code: "excess_permissions" });
    expect(tokenRequests()).toBe(1);
  });
});

describe("no token", () => {
  test.each([
    ["no connection is stored", undefined],
    ["no installation was found", { installationId: null, status: "not_installed" } as const],
  ])("%s", async (_name, stored) => {
    connection = stored;

    expect(await refusal(tokens.get())).toMatchObject({ code: "not_connected" });
    expect(tokenRequests()).toBe(0);
  });

  test("GitHub refuses: the error has the status and no word of the answer", async () => {
    fake.control.updateInstallation({ id: INSTALLATION_ID, suspended: true });

    const error = await refusal(tokens.get());

    expect(error).toMatchObject({ code: "refused", status: 403 });
    expect(traces(error)).not.toContain("suspended");
    expect(traces(error)).not.toContain(sentJwt());
  });

  test.each([
    ["is no JSON", `not json ${REFUSED_TOKEN}`],
    ["has no permissions", goodAnswer({ permissions: undefined })],
    ["has an empty token", goodAnswer({ token: "" })],
    ["has a strange end", goodAnswer({ expires_at: "soon" })],
    ["has a token that has almost ended", goodAnswer({ expires_at: new Date().toISOString() })],
  ])("the answer %s", async (_name, body) => {
    answerOnce(body);

    const error = await refusal(tokens.get());

    expect(error).toMatchObject({ code: "invalid_answer" });
    expect(traces(error)).not.toContain(REFUSED_TOKEN);
  });

  test("a broken connection keeps its own error, and the next caller asks again", async () => {
    fake.control.addFault({
      match: { kind: "token" },
      effect: { type: "disconnect" },
      times: 1,
    });

    const error = await refusal(tokens.get());

    expect(error).toBeInstanceOf(OutboundError);
    expect(await tokens.get()).toContain(TOKEN_MARKER);
    expect(traces(error)).not.toContain(sentJwt());
  });
});
