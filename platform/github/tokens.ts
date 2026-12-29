import "server-only";
import type { KeyObject } from "node:crypto";
import { isDeepStrictEqual } from "node:util";
import { z } from "zod";
import type { Config } from "@/platform/config";
import type { Database } from "@/platform/db";
import { githubConnection } from "@/platform/db/schema";
import type { OutboundFetch } from "@/platform/http/outbound";
import { signAppJwt } from "./app-jwt";
import { readRateLimitHit, type RateLimitHit } from "./schemas";

/** Everything that DevBoard asks for and accepts (ADR-0002). */
export const READ_PERMISSIONS = {
  metadata: "read",
  contents: "read",
  issues: "read",
  pull_requests: "read",
} as const;

/**
 * Whether these are the four read permissions, no more and no fewer.
 *
 * The answer to a token request lists what the token may do, and DevBoard asks for read access. So it does
 * not show what the App may do: only the permissions of the installation do, which
 * `installation-reconcile` checks with this function.
 */
export const hasOnlyReadPermissions = (permissions: unknown): boolean =>
  isDeepStrictEqual(permissions, READ_PERMISSIONS);

export type TokenErrorCode =
  /** No installation is stored. */
  | "not_connected"
  /** The last check of the installation found too many permissions. Nothing was asked for. */
  | "excess_permissions"
  /** The token itself has other permissions than those asked for. It is discarded. */
  | "wrong_permissions"
  /** GitHub gave no token. `status` says more. */
  | "refused"
  | "invalid_answer"
  /** The connection changed during every attempt of this call. The next call may have more luck. */
  | "connection_changed";

/** Why there is no token. Holds no word of GitHub's answer, because that can hold a token. */
export class TokenError extends Error {
  override readonly name = "TokenError";

  constructor(
    readonly code: TokenErrorCode,
    readonly status?: number,
    /** GitHub refused because of a limit of the App. Its kind and time, and no text. */
    readonly hit?: RateLimitHit,
  ) {
    super(`No access to the installation: ${code}`);
  }
}

export interface TokenOptions {
  readonly config: Pick<Config<"worker">, "githubAppId" | "githubApiUrl">;
  readonly appKey: KeyObject;
  readonly database: Pick<Database, "select">;
  /** Sends the token requests, so that they can share the budget of all others. */
  readonly fetch: OutboundFetch;
  /** The date in milliseconds. */
  readonly now?: () => number;
}

export interface InstallationTokens {
  /**
   * A token that is valid for some minutes more. Ask again for each request and do not keep it: every call
   * reads the stored status of the connection. Fails with `TokenError`, or with the error of `fetch`.
   */
  readonly get: () => Promise<string>;
  /**
   * Forgets every token at once, before this returns its promise. For "Delete all data" (ADR-0007) and for
   * a token that GitHub answers with 401. `get()` asks GitHub for a new one, if the connection still allows.
   * No token from before the call is given out or kept afterwards.
   *
   * The promise gives the forgotten tokens, so that the caller can revoke them: those in memory, with the
   * ones that a renewal has replaced, and those of all requests still in flight. It waits for these requests,
   * so up to the time limit of `fetch`, and never rejects: a request that fails gives no token. A token can
   * be named after its end, or more than once, for example by two calls during one request. So whoever
   * revokes them must accept that GitHub does not know a token any more.
   *
   * Not handed back: a token that was refused for wrong permissions, or that came in an invalid answer. The
   * first is discarded when it arrives (ADR-0002), and in the second there may be no token to read. Neither
   * is ever used or kept, and GitHub ends it after an hour.
   *
   * With `refused`, the token that GitHub answered with 401, the call is not the end of the others: GitHub
   * may still accept them. They are never given out again, but the next call without `refused` hands back
   * those that have not ended, so that "Delete all data" can revoke them.
   *
   * This function sends nothing to GitHub.
   */
  readonly drop: (refused?: string) => Promise<readonly string[]>;
}

/** One request for a token. All callers for the same installation share it. */
interface TokenRequest {
  readonly installationId: number;
  /** How often `drop()` had been called when it started. After one more call, its token is not used. */
  readonly drops: number;
  readonly token: Promise<Token>;
}

interface Token {
  readonly installationId: number;
  readonly text: string;
  readonly expiresAt: number;
}

const MINUTE = 60_000;
const CREATED = 201;
/** Far above the 15 seconds of a request with its repetitions, so no token ends on its way. */
const RENEW_BEFORE_END_MS = 5 * MINUTE;
/**
 * GitHub's tokens live one hour. The rest is room for clocks that do not agree. A later end is shortened and
 * not refused: a clock that is some minutes slow must not stop the sync, and to renew early is always safe.
 */
const LONGEST_LIFE_MS = 65 * MINUTE;
/**
 * How long a token stays after its end, only for `drop()`. By a clock that runs ahead a token ends too
 * early, and GitHub still accepts it. A clock more than about a minute ahead gets no tokens at all, because
 * GitHub refuses its JWT; the rest is room for a clock that jumps.
 */
const FORGET_AFTER_END_MS = 5 * MINUTE;
/** Of one call. One is normal, and two if the App was installed anew or `drop()` was called meanwhile. */
const MAX_ATTEMPTS = 3;

/** GitHub sends more fields. Nothing checks the form of the token, because GitHub changes it. */
const answerSchema = z.looseObject({
  token: z.string().min(1),
  expires_at: z.iso.datetime({ offset: true }),
  permissions: z.record(z.string(), z.string()),
});

/** The tokens of the one installation. They exist only in the memory of `worker` (ADR-0002). */
export function createInstallationTokens(options: TokenOptions): InstallationTokens {
  const { database, now = Date.now } = options;
  /** Oldest first. The last one of an installation is in use; `drop()` hands back the others too. */
  let held: readonly Token[] = [];
  /** Forgotten because of a refused token. Never given out again, and only here for `drop()`. */
  let setAside: readonly Token[] = [];
  /** Until they are settled, also after `drop()`, so that each of its calls waits for their tokens. */
  const requests = new Set<TokenRequest>();
  let drops = 0;
  /** Those of them that hand back every token, and leave none behind. */
  let handBacks = 0;

  function withoutEnded(list: readonly Token[]): readonly Token[] {
    const oldestEnd = now() - FORGET_AFTER_END_MS;
    return list.filter(({ expiresAt }) => expiresAt > oldestEnd);
  }

  function request(installationId: number): Promise<Token> {
    const shared = [...requests].find(
      (other) => other.installationId === installationId && other.drops === drops,
    );
    if (shared) return shared.token;
    const handBacksBefore = handBacks;
    const own: TokenRequest = {
      installationId,
      drops,
      token: requestToken(options, installationId, now)
        .then((token) => {
          if (own.drops === drops) held = [...withoutEnded(held), token];
          // Otherwise a `drop()` that hands back every token waits for this one.
          else if (handBacksBefore === handBacks) setAside = [...withoutEnded(setAside), token];
          return token;
        })
        .finally(() => requests.delete(own)),
    };
    requests.add(own);
    return own.token;
  }

  return {
    async get() {
      for (let attempt = 0; attempt < MAX_ATTEMPTS; attempt++) {
        const dropsBefore = drops;
        const installationId = await readInstallation(database);
        // What was read may be older than the deletion that called `drop()`.
        if (drops !== dropsBefore) continue;
        const known = held.findLast((token) => token.installationId === installationId);
        if (known && isUsable(known, now())) return known.text;

        const { text } = await request(installationId);
        // Read last, so a check that finds too much during the request stops its token too.
        const idNow = await readInstallation(database);
        if (idNow === installationId && drops === dropsBefore) return text;
      }
      throw new TokenError("connection_changed");
    },
    async drop(refused) {
      const inMemory = [...withoutEnded(setAside), ...held];
      held = [];
      setAside = refused === undefined ? [] : inMemory.filter(({ text }) => text !== refused);
      drops++;
      if (refused === undefined) handBacks++;
      const ended = await Promise.allSettled([...requests].map(({ token }) => token));
      const inFlight = ended.flatMap((end) => (end.status === "fulfilled" ? [end.value] : []));
      return [...inMemory, ...inFlight].map(({ text }) => text);
    },
  };
}

const isUsable = ({ expiresAt }: Token, now: number): boolean =>
  expiresAt - RENEW_BEFORE_END_MS > now;

/** The stored installation, unless its status forbids every token. */
async function readInstallation(database: TokenOptions["database"]): Promise<number> {
  const [connection] = await database
    .select({ id: githubConnection.installationId, status: githubConnection.status })
    .from(githubConnection);
  if (connection?.status === "excess_permissions") throw new TokenError("excess_permissions");
  if (typeof connection?.id !== "number") throw new TokenError("not_connected");
  return connection.id;
}

async function requestToken(
  { config, appKey, fetch }: TokenOptions,
  installationId: number,
  clock: () => number,
): Promise<Token> {
  const now = clock();
  const jwt = await signAppJwt(config.githubAppId, appKey, now);
  const response = await fetch(
    `${config.githubApiUrl}/app/installations/${installationId}/access_tokens`,
    {
      method: "POST",
      headers: {
        accept: "application/vnd.github+json",
        authorization: `Bearer ${jwt}`,
        "content-type": "application/json",
        "user-agent": "DevBoard",
        "x-github-api-version": "2026-03-10",
      },
      body: JSON.stringify({ permissions: READ_PERMISSIONS }),
    },
  );
  // The errors of both parsers are dropped, because they can quote the answer.
  const body: unknown = await response.json().catch(() => undefined);
  if (response.status !== CREATED) {
    const hit = readRateLimitHit(response, body, clock()) ?? undefined;
    throw new TokenError("refused", response.status, hit);
  }
  const answer = answerSchema.safeParse(body).data;
  if (!answer) throw new TokenError("invalid_answer");
  if (!hasOnlyReadPermissions(answer.permissions)) throw new TokenError("wrong_permissions");
  const expiresAt = Math.min(Date.parse(answer.expires_at), now + LONGEST_LIFE_MS);
  const token = { installationId, text: answer.token, expiresAt };
  if (!isUsable(token, now)) throw new TokenError("invalid_answer");
  return token;
}
