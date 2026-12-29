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

/** Stands for the one row of `github_connection`. The integration test reads the real one. */
const database = {
  select: () => ({
    from: () =>
      Promise.resolve(
        connection ? [{ id: connection.installationId, status: connection.status }] : [],
      ),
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
  tokens = createTokens();
});
afterEach(() => fake.close());

function pass(ms: number): void {
  passed += ms;
  fake.control.advanceClock({ ms });
}

const tokenRequests = () => fake.control.requests({ kind: "token" }).length;

/** What GitHub says to a reader with this token. */
const readWith = async (token: string) =>
  (
    await fetch(`${fake.urls.api}/installation/repositories`, {
      headers: { authorization: `Bearer ${token}`, "user-agent": "DevBoard" },
    })
  ).status;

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
    const jwt = sent[0]?.authorization?.replace("Bearer ", "") ?? "";
    expect(jwt).toMatch(/^eyJ/);
    expect(traces(error)).not.toContain(jwt);
  });
});
