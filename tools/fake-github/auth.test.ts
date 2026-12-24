import { generateKeyPairSync, createHash } from "node:crypto";
import { existsSync, mkdtempSync, readFileSync, rmSync, statSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { SignJWT } from "jose";
import { afterEach, beforeEach, describe, expect, test } from "vitest";

import { OWNER, VISITOR } from "./app";
import { startFakeGithub, type FakeGithub } from "./server";

const MINUTE = 60_000;
const HOUR = 60 * MINUTE;
const VERIFIER = "a-verifier-of-a-test-with-at-least-43-characters";
const CHALLENGE = createHash("sha256").update(VERIFIER).digest("base64url");
const CALLBACK = "http://localhost:3000/auth/github/callback";

let fake: FakeGithub;

beforeEach(async () => {
  fake = await startFakeGithub();
});
afterEach(() => fake.close());

/** Opens the authorisation page and returns the address that the browser is sent to. */
async function authorize(changes: Record<string, string | undefined> = {}): Promise<Response> {
  const query = {
    client_id: fake.credentials.clientId,
    redirect_uri: CALLBACK,
    state: "a-state",
    code_challenge: CHALLENGE,
    code_challenge_method: "S256",
    ...changes,
  };
  const url = new URL("/login/oauth/authorize", fake.urls.web);
  for (const [name, value] of Object.entries(query)) {
    if (value !== undefined) url.searchParams.set(name, value);
  }
  return fetch(url, { redirect: "manual" });
}

const target = (response: Response) => new URL(response.headers.get("location") ?? "missing:");

async function newCode(changes?: Record<string, string | undefined>): Promise<string> {
  return target(await authorize(changes)).searchParams.get("code") ?? "";
}

async function exchange(changes: Record<string, string | undefined>) {
  const fields = {
    client_id: fake.credentials.clientId,
    client_secret: fake.credentials.clientSecret,
    redirect_uri: CALLBACK,
    code_verifier: VERIFIER,
    ...changes,
  };
  const body = new URLSearchParams(
    Object.entries(fields).filter((entry): entry is [string, string] => entry[1] !== undefined),
  );
  const response = await fetch(new URL("/login/oauth/access_token", fake.urls.web), {
    method: "POST",
    headers: { accept: "application/json" },
    body,
  });
  return (await response.json()) as Record<string, unknown>;
}

const callApi = (path: string, authorization?: string, init: RequestInit = {}) =>
  fetch(new URL(path, fake.urls.api), {
    ...init,
    headers: { "x-github-api-version": "2026-03-10", ...(authorization && { authorization }) },
  });

async function userToken(): Promise<string> {
  return String((await exchange({ code: await newCode() })).access_token);
}

describe("authorisation page", () => {
  test("sends the browser back with a code and the state", async () => {
    const response = await authorize();

    expect(response.status).toBe(302);
    expect(target(response).origin + target(response).pathname).toBe(CALLBACK);
    expect(target(response).searchParams.get("state")).toBe("a-state");
    expect(target(response).searchParams.get("code")).toMatch(/^\w{20,}$/);
  });

  test("uses the first callback address when none is named", async () => {
    const response = await authorize({ redirect_uri: undefined, state: undefined });

    expect(target(response).href).toMatch(new RegExp(`^${CALLBACK}\\?code=\\w+$`));
  });

  test("sends an unregistered redirect address to the registered one, with an error", async () => {
    const response = await authorize({ redirect_uri: "https://evil.test/callback" });

    expect(target(response).origin + target(response).pathname).toBe(CALLBACK);
    expect(target(response).searchParams.get("error")).toBe("redirect_uri_mismatch");
    expect(target(response).searchParams.get("state")).toBe("a-state");
    expect(target(response).searchParams.has("code")).toBe(false);
  });

  test("reports a user who refuses", async () => {
    fake.control.signIn({ decision: "deny" });

    expect(target(await authorize()).searchParams.get("error")).toBe("access_denied");
  });

  test.each([
    ["an unknown client", { client_id: "another-client" }, 404],
    ["the plain method", { code_challenge_method: "plain" }, 400],
    ["a method without a challenge", { code_challenge: undefined }, 400],
    ["a challenge without a method", { code_challenge_method: undefined }, 400],
    ["a challenge of another length", { code_challenge: "short" }, 400],
  ])("refuses %s", async (_name, changes, status) => {
    expect((await authorize(changes)).status).toBe(status);
  });
});

describe("code exchange", () => {
  test("code exchange checks PKCE", async () => {
    const wrong = await exchange({ code: await newCode(), code_verifier: "another-verifier" });
    const missing = await exchange({ code: await newCode(), code_verifier: undefined });
    const right = await exchange({ code: await newCode() });

    expect(wrong).toMatchObject({ error: "bad_verification_code" });
    expect(missing).toMatchObject({ error: "bad_verification_code" });
    expect(right).toEqual({
      access_token: expect.stringMatching(/^ghu_/) as string,
      expires_in: 28_800,
      refresh_token: expect.stringMatching(/^ghr_/) as string,
      refresh_token_expires_in: 15_897_600,
      scope: "",
      token_type: "bearer",
    });
  });

  test("a code works once", async () => {
    const code = await newCode();
    await exchange({ code });

    expect(await exchange({ code })).toMatchObject({ error: "bad_verification_code" });
  });

  test("a code expires after 10 minutes", async () => {
    const [early, late] = [await newCode(), await newCode()];

    fake.control.advanceClock({ ms: 10 * MINUTE - 5_000 });
    expect(await exchange({ code: early })).toHaveProperty("access_token");
    fake.control.advanceClock({ ms: 5_000 });
    expect(await exchange({ code: late })).toMatchObject({ error: "bad_verification_code" });
  });

  test("refuses another redirect address and other client credentials", async () => {
    fake.control.updateApp({ callbackUrls: [CALLBACK, "http://localhost:3000/other"] });

    expect(
      await exchange({ code: await newCode(), redirect_uri: "https://evil.test/" }),
    ).toMatchObject({ error: "redirect_uri_mismatch" });
    expect(
      await exchange({ code: await newCode(), redirect_uri: "http://localhost:3000/other" }),
    ).toMatchObject({ error: "redirect_uri_mismatch" });
    expect(await exchange({ code: await newCode(), client_secret: "wrong" })).toMatchObject({
      error: "incorrect_client_credentials",
    });
  });

  test("answers as a form without an Accept header for JSON", async () => {
    const url = new URL("/login/oauth/access_token", fake.urls.web);
    url.search = new URLSearchParams({
      client_id: fake.credentials.clientId,
      client_secret: fake.credentials.clientSecret,
      code: await newCode(),
      code_verifier: VERIFIER,
    }).toString();
    const response = await fetch(url, { method: "POST" });

    expect(response.headers.get("content-type")).toContain("application/x-www-form-urlencoded");
    expect(new URLSearchParams(await response.text()).get("access_token")).toMatch(/^ghu_/);
  });

  test("accepts the fields as JSON", async () => {
    const response = await fetch(new URL("/login/oauth/access_token", fake.urls.web), {
      method: "POST",
      headers: { accept: "application/json", "content-type": "application/json" },
      body: JSON.stringify({
        client_id: fake.credentials.clientId,
        client_secret: fake.credentials.clientSecret,
        code: await newCode(),
        code_verifier: VERIFIER,
      }),
    });

    expect(await response.json()).toHaveProperty("access_token");
  });
});

describe("user token", () => {
  test("names the signed-in account by its ID", async () => {
    const owner = await callApi("/user", `Bearer ${await userToken()}`);
    fake.control.signIn({ login: VISITOR.login });
    const visitor = await callApi("/user", `Bearer ${await userToken()}`);

    expect(await owner.json()).toMatchObject({ id: OWNER.id, login: OWNER.login, type: "User" });
    expect(await visitor.json()).toMatchObject({ id: VISITOR.id, login: VISITOR.login });
  });

  test("is revoked with the client credentials", async () => {
    const token = await userToken();
    const { clientId, clientSecret } = fake.credentials;
    const revoke = (secret: string) =>
      callApi(
        `/applications/${clientId}/token`,
        `Basic ${Buffer.from(`${clientId}:${secret}`).toString("base64")}`,
        { method: "DELETE", body: JSON.stringify({ access_token: token }) },
      );

    expect((await revoke("wrong")).status).toBe(401);
    expect((await callApi("/user", `Bearer ${token}`)).status).toBe(200);
    expect((await revoke(clientSecret)).status).toBe(204);
    expect((await callApi("/user", `Bearer ${token}`)).status).toBe(401);
    expect((await revoke(clientSecret)).status).toBe(422);
  });

  test("expires after 8 hours", async () => {
    const token = await userToken();
    fake.control.advanceClock({ ms: 8 * HOUR });

    expect((await callApi("/user", `Bearer ${token}`)).status).toBe(401);
  });

  test("is needed for the user, and other credentials are refused", async () => {
    const app = await callApi("/user", `Bearer ${await fake.appJwt()}`);
    const installation = await callApi("/user", `Bearer ${fake.installationToken()}`);

    expect((await callApi("/user")).status).toBe(401);
    expect(app.status).toBe(403);
    expect(installation.status).toBe(403);
    expect(await installation.json()).toMatchObject({
      message: "Resource not accessible by integration",
      status: "403",
    });
  });
});

describe("App JWT", () => {
  const seconds = () => Math.floor(Date.now() / 1000);
  const statusOf = async (jwt: string, scheme = "Bearer") =>
    (await callApi("/app", `${scheme} ${jwt}`)).status;

  test("accepts the App ID and the client ID as issuer, up to 10 minutes ahead", async () => {
    const claims = { iat: seconds() - 60, exp: seconds() + 599 };

    expect(await statusOf(await fake.appJwt(claims))).toBe(200);
    expect(await statusOf(await fake.appJwt({ ...claims, iss: fake.credentials.clientId }))).toBe(
      200,
    );
  });

  test.each([
    ["another issuer", { iss: "999" }],
    ["no issuer", { iss: undefined }],
    ["an end more than 10 minutes ahead", { exp: Math.floor(Date.now() / 1000) + 660 }],
    ["an end in the past", { exp: Math.floor(Date.now() / 1000) - 1 }],
    ["no end", { exp: undefined }],
    ["a start in the future", { iat: Math.floor(Date.now() / 1000) + 60 }],
    ["no start", { iat: undefined }],
  ])("refuses %s", async (_name, claims) => {
    expect(await statusOf(await fake.appJwt(claims))).toBe(401);
  });

  test("refuses another key, another algorithm, another scheme and broken text", async () => {
    const claims = {
      iss: fake.credentials.appId,
      iat: seconds() - 60,
      exp: seconds() + 300,
    };
    const other = generateKeyPairSync("rsa", { modulusLength: 2048 }).privateKey;
    const sign = (alg: string, key: Parameters<SignJWT["sign"]>[0]) =>
      new SignJWT(claims).setProtectedHeader({ alg }).sign(key);

    expect(await statusOf(await sign("RS256", other))).toBe(401);
    expect(await statusOf(await sign("HS256", Buffer.alloc(32, 1)))).toBe(401);
    expect(await statusOf(await fake.appJwt(), "token")).toBe(401);
    expect(await statusOf("a.b.c")).toBe(401);
    expect(await statusOf("nothing", "Digest")).toBe(401);
  });
});

describe("App key file", () => {
  test("is created once, only for its owner, and used again", async () => {
    const folder = mkdtempSync(join(tmpdir(), "fake-github-"));
    const appKeyFile = join(folder, "app.pem");
    try {
      const first = await startFakeGithub({ appKeyFile });
      await first.close();
      const second = await startFakeGithub({ appKeyFile });
      await second.close();

      expect(existsSync(appKeyFile)).toBe(true);
      expect(statSync(appKeyFile).mode & 0o777).toBe(0o600);
      expect(readFileSync(appKeyFile, "utf8")).toBe(first.credentials.privateKey);
      expect(second.credentials.privateKey).toBe(first.credentials.privateKey);
      expect(fake.credentials.privateKey).not.toBe(first.credentials.privateKey);
    } finally {
      rmSync(folder, { recursive: true });
    }
  });

  test("a file that cannot be used stops the start", async () => {
    await expect(startFakeGithub({ appKeyFile: "/dev/null/app.pem" })).rejects.toThrow("ENOTDIR");
  });
});
