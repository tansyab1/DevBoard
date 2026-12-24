/**
 * Who is calling: the registration of the App, sign-in with OAuth and PKCE, the JWT of the App, and
 * all tokens. Every credential is made at the start and is worth nothing at GitHub.
 *
 * Sources, read on 2026-12-24:
 * - https://docs.github.com/en/apps/creating-github-apps/authenticating-with-a-github-app/generating-a-user-access-token-for-a-github-app
 * - https://docs.github.com/en/apps/creating-github-apps/authenticating-with-a-github-app/generating-a-json-web-token-jwt-for-a-github-app
 * - https://docs.github.com/en/apps/oauth-apps/building-oauth-apps/authorizing-oauth-apps (code: 10 minutes)
 * - https://docs.github.com/en/apps/oauth-apps/maintaining-oauth-apps/troubleshooting-authorization-request-errors
 * - https://docs.github.com/en/apps/oauth-apps/maintaining-oauth-apps/troubleshooting-oauth-app-access-token-request-errors
 * - https://docs.github.com/en/rest/apps/oauth-applications#delete-an-app-token
 *
 * Not documented, so T-136 compares it: the error for a wrong PKCE verifier, the status 200 of
 * exchange errors, that a failed exchange uses up the code, the answers to a wrong challenge or an
 * unknown client, and the texts for a refused JWT. Left out: the consent page (the signed-in account
 * agrees at once), refresh tokens beyond their presence, wildcard callback addresses, XML answers.
 */
import {
  createHash,
  createPrivateKey,
  createPublicKey,
  generateKeyPairSync,
  randomBytes,
  type KeyObject,
} from "node:crypto";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { jwtVerify, SignJWT, type JWTPayload } from "jose";
import { z } from "zod";

import type { Repository } from "./app";
import { problem, type Answer, type Now } from "./limits";
import type { Route } from "./server";

const SECOND = 1_000;
const MINUTE = 60 * SECOND;
const HOUR = 60 * MINUTE;
const CODE_LIFETIME = 10 * MINUTE;
const LONGEST_JWT = 10 * MINUTE;
const INSTALLATION_TOKEN_LIFETIME = HOUR;
const USER_TOKEN_SECONDS = 28_800;
const REFRESH_TOKEN_SECONDS = 15_897_600;
const KEY_BITS = 2_048;
const OWNER_ONLY = 0o600;

/** Part of every token, so that a test can search a database or a log for tokens. */
export const TOKEN_MARKER = "fakegithub";

export interface AppRegistration {
  readonly id: number;
  readonly slug: string;
  readonly name: string;
  readonly clientId: string;
  readonly clientSecret: string;
  readonly callbackUrls: readonly string[];
  readonly setupUrl: string | null;
}

export interface InstallationCaller {
  readonly type: "installation";
  readonly installationId: number;
  readonly permissions: Readonly<Record<string, string>>;
  /** Only these repositories, or `null` for all that the installation has. */
  readonly repositoryIds: readonly number[] | null;
}
export type Caller =
  | { readonly type: "anonymous" }
  | { readonly type: "app" }
  | { readonly type: "oauth-app" }
  | { readonly type: "user"; readonly accountId: number }
  | InstallationCaller;

/** The name of a caller in the log and for its limits. Tokens of one installation share it. */
export const callerKey = (caller: Caller): string => {
  if (caller.type === "installation") return `installation:${caller.installationId}`;
  if (caller.type === "user") return `user:${caller.accountId}`;
  return caller.type;
};

/** Reads the App key, or makes one. GitHub hands out PKCS#1. */
export function appKey(file?: string): string {
  if (file !== undefined && existsSync(file)) return readFileSync(file, "utf8");
  const { privateKey } = generateKeyPairSync("rsa", { modulusLength: KEY_BITS });
  const pem = privateKey.export({ type: "pkcs1", format: "pem" }).toString();
  if (file !== undefined) writeFileSync(file, pem, { mode: OWNER_ONLY, flag: "wx" });
  return pem;
}

interface Token {
  readonly caller: Caller;
  readonly expiresAt: number;
}
interface Grant {
  readonly accountId: number;
  readonly redirectUri: string;
  readonly challenge: string | null;
  readonly expiresAt: number;
}

export const updateAppSchema = z.strictObject({
  callbackUrls: z.array(z.url()).min(1).optional(),
  setupUrl: z.url().nullable().optional(),
});

/** Errors of the sign-in, with GitHub's own words. */
const AUTHORIZE_ERRORS = {
  redirect_uri_mismatch:
    "The redirect_uri MUST match the registered callback URL for this application.",
  access_denied: "The user has denied your application access.",
};
const EXCHANGE_ERRORS = {
  incorrect_client_credentials: "The client_id and/or client_secret passed are incorrect.",
  redirect_uri_mismatch:
    "The redirect_uri MUST match the registered callback URL for this application.",
  bad_verification_code: "The code passed is incorrect or expired.",
};

const exchangeError = (error: keyof typeof EXCHANGE_ERRORS): Record<string, string> => ({
  error,
  error_description: EXCHANGE_ERRORS[error],
  error_uri: `/apps/managing-oauth-apps/troubleshooting-oauth-app-access-token-request-errors/#${error.replaceAll("_", "-")}`,
});

/** Sends the browser to an address with these parameters. */
export const redirect = (address: string, query: Record<string, string | undefined>): Answer => {
  const url = new URL(address);
  for (const [name, value] of Object.entries(query)) {
    if (value !== undefined) url.searchParams.set(name, value);
  }
  return { status: 302, headers: { location: url.href } };
};

const badCredentials = problem(401, "Bad credentials");
const SHA256_IN_BASE64URL = /^[\w-]{43}$/;
const sha256 = (text: string) => createHash("sha256").update(text).digest("base64url");
/** Three parts of base64url. Tokens of GitHub start with a prefix such as `ghs_`. */
const isJwt = (text: string) => /^(?!gh\w_)[\w-]+\.[\w-]+\.[\w-]+$/.test(text);

export class Auth {
  readonly #now: Now;
  readonly #privateKey: KeyObject;
  readonly #publicKey: KeyObject;
  readonly #tokens = new Map<string, Token>();
  readonly #grants = new Map<string, Grant>();
  #app: AppRegistration;

  constructor(now: Now, app: AppRegistration, privateKey: string) {
    this.#now = now;
    this.#app = app;
    this.#privateKey = createPrivateKey(privateKey);
    this.#publicKey = createPublicKey(this.#privateKey);
  }

  get app(): AppRegistration {
    return this.#app;
  }

  updateApp(change: z.infer<typeof updateAppSchema>): void {
    this.#app = {
      ...this.#app,
      callbackUrls: change.callbackUrls ?? this.#app.callbackUrls,
      setupUrl: change.setupUrl === undefined ? this.#app.setupUrl : change.setupUrl,
    };
  }

  // --- JWT of the App ----------------------------------------------------------------------------

  /** A right JWT, unless a claim is changed. `undefined` leaves a claim out. */
  signJwt(change: JWTPayload = {}): Promise<string> {
    const now = Math.floor(this.#now() / SECOND);
    const claims = { iat: now - 60, exp: now + 540, iss: String(this.#app.id), ...change };
    return new SignJWT(claims).setProtectedHeader({ alg: "RS256" }).sign(this.#privateKey);
  }

  async #isAppJwt(jwt: string): Promise<boolean> {
    let claims: JWTPayload;
    try {
      const options = { algorithms: ["RS256"], currentDate: new Date(this.#now()) };
      claims = (await jwtVerify(jwt, this.#publicKey, options)).payload;
    } catch {
      // Every reason is the same refusal.
      return false;
    }
    const { iss, iat, exp } = claims;
    return (
      [String(this.#app.id), this.#app.clientId].includes(String(iss)) &&
      iat !== undefined &&
      iat * SECOND <= this.#now() &&
      exp !== undefined &&
      exp * SECOND <= this.#now() + LONGEST_JWT
    );
  }

  // --- Tokens ------------------------------------------------------------------------------------

  #issue(prefix: string, caller: Caller, lifetime: number) {
    const token = `${prefix}${TOKEN_MARKER}${randomBytes(20).toString("hex")}`;
    const expiresAt = this.#now() + lifetime;
    this.#tokens.set(token, { caller, expiresAt });
    return { token, expiresAt };
  }

  /** As long as GitHub's newer tokens, so that code which checks the length fails here. */
  issueInstallationToken(caller: InstallationCaller) {
    const filler = randomBytes(150).toString("base64url");
    return this.#issue(`ghs_${this.#app.id}_${filler}.`, caller, INSTALLATION_TOKEN_LIFETIME);
  }

  revoke(token: string): void {
    this.#tokens.delete(token);
  }

  /** The caller behind an `Authorization` header, or the refusal. */
  async authenticate(header: string | undefined): Promise<Caller | { readonly refusal: Answer }> {
    if (header === undefined) return { type: "anonymous" };
    const [, scheme = "", value = ""] = /^(\S+) +(\S+)$/.exec(header) ?? [];
    const kind = scheme.toLowerCase();
    if (kind === "basic") {
      const { clientId, clientSecret } = this.#app;
      const isRight = Buffer.from(value, "base64").toString() === `${clientId}:${clientSecret}`;
      return isRight ? { type: "oauth-app" } : { refusal: badCredentials };
    }
    // "In most cases, you can use Bearer or token", but a JWT needs Bearer.
    if (kind === "bearer" && isJwt(value)) {
      return (await this.#isAppJwt(value))
        ? { type: "app" }
        : { refusal: problem(401, "A JSON web token could not be decoded") };
    }
    const token = ["bearer", "token"].includes(kind) ? this.#tokens.get(value) : undefined;
    return token && token.expiresAt > this.#now() ? token.caller : { refusal: badCredentials };
  }

  // --- Sign-in -----------------------------------------------------------------------------------

  /** `accountId` is the account that agrees, or `null` if it refuses. */
  authorize(query: Readonly<Record<string, string>>, accountId: number | null): Answer {
    const { client_id, redirect_uri, state, code_challenge, code_challenge_method } = query;
    if (client_id !== this.#app.clientId) return problem(404, "Not Found");
    const [firstCallback = ""] = this.#app.callbackUrls;
    const fail = (error: keyof typeof AUTHORIZE_ERRORS) =>
      redirect(firstCallback, { error, error_description: AUTHORIZE_ERRORS[error], state });
    if (redirect_uri !== undefined && !this.#app.callbackUrls.includes(redirect_uri)) {
      return fail("redirect_uri_mismatch");
    }
    const hasPkce = code_challenge !== undefined || code_challenge_method !== undefined;
    const isRightPkce =
      code_challenge_method === "S256" && SHA256_IN_BASE64URL.test(code_challenge ?? "");
    if (hasPkce && !isRightPkce) return problem(400, "PKCE needs an S256 challenge and its method");
    if (accountId === null) return fail("access_denied");

    const code = randomBytes(10).toString("hex");
    const redirectUri = redirect_uri ?? firstCallback;
    this.#grants.set(code, {
      accountId,
      redirectUri,
      challenge: code_challenge ?? null,
      expiresAt: this.#now() + CODE_LIFETIME,
    });
    return redirect(redirectUri, { code, state });
  }

  exchange(fields: Readonly<Record<string, unknown>>): Record<string, string | number> {
    const { client_id, client_secret, code, redirect_uri, code_verifier } = fields;
    if (client_id !== this.#app.clientId || client_secret !== this.#app.clientSecret) {
      return exchangeError("incorrect_client_credentials");
    }
    const grant = this.#grants.get(String(code));
    this.#grants.delete(String(code));
    if (!grant || grant.expiresAt <= this.#now()) return exchangeError("bad_verification_code");
    if (redirect_uri !== undefined && redirect_uri !== grant.redirectUri) {
      return exchangeError("redirect_uri_mismatch");
    }
    if (grant.challenge !== null && sha256(String(code_verifier)) !== grant.challenge) {
      return exchangeError("bad_verification_code");
    }
    const caller = { type: "user", accountId: grant.accountId } as const;
    return {
      access_token: this.#issue("ghu_", caller, USER_TOKEN_SECONDS * SECOND).token,
      expires_in: USER_TOKEN_SECONDS,
      refresh_token: `ghr_${TOKEN_MARKER}${randomBytes(20).toString("hex")}`,
      refresh_token_expires_in: REFRESH_TOKEN_SECONDS,
      scope: "",
      token_type: "bearer",
    };
  }

  revokeUserToken(token: unknown): Answer {
    const isUserToken = this.#tokens.get(String(token))?.caller.type === "user";
    if (!isUserToken) return problem(422, "Validation Failed");
    this.revoke(String(token));
    return { status: 204 };
  }
}

/** Why this caller may not use this endpoint. */
export function refusalOf(
  { callers, permission }: Route,
  caller: Caller,
  repository: Repository | undefined,
): Answer | undefined {
  if (callers && !callers.includes(caller.type)) {
    if (caller.type === "anonymous") return problem(401, "Requires authentication");
    return callers.includes("app")
      ? problem(401, "A JSON web token could not be decoded")
      : problem(403, "Resource not accessible by integration");
  }
  const isMissing =
    permission !== undefined &&
    caller.type === "installation" &&
    caller.permissions[permission] === undefined;
  return isMissing && repository?.private !== false
    ? problem(403, "Resource not accessible by integration")
    : undefined;
}

/** `consent` gives the account that agrees on the authorisation page, or `null`. */
export const authRoutes = (auth: Auth, consent: () => number | null): readonly Route[] => [
  {
    service: "web",
    method: "GET",
    path: "/login/oauth/authorize",
    kind: "authorize",
    handle: ({ query }) => auth.authorize(query, consent()),
  },
  {
    service: "web",
    method: "POST",
    path: "/login/oauth/access_token",
    kind: "token_exchange",
    handle({ query, body, headers }) {
      const result = auth.exchange({ ...query, ...body });
      if (headers.accept?.includes("json")) return { status: 200, body: result };
      const fields = Object.entries(result).map(([name, value]) => [name, String(value)]);
      return {
        status: 200,
        headers: { "content-type": "application/x-www-form-urlencoded; charset=utf-8" },
        body: new URLSearchParams(fields).toString(),
      };
    },
  },
  {
    service: "api",
    method: "DELETE",
    path: "/applications/{client_id}/token",
    kind: "user_token_revocation",
    callers: ["oauth-app"],
    handle: ({ params, body }) =>
      params.client_id === auth.app.clientId
        ? auth.revokeUserToken(body.access_token)
        : problem(404, "Not Found"),
  },
];
