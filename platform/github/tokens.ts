import "server-only";
import type { KeyObject } from "node:crypto";
import { isDeepStrictEqual } from "node:util";
import { z } from "zod";
import type { Config } from "@/platform/config";
import type { Database } from "@/platform/db";
import { githubConnection } from "@/platform/db/schema";
import type { OutboundFetch } from "@/platform/http/outbound";
import { signAppJwt } from "./app-jwt";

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
  | "invalid_answer";

/** Why there is no token. Holds no word of GitHub's answer, because that can hold a token. */
export class TokenError extends Error {
  override readonly name = "TokenError";

  constructor(
    readonly code: TokenErrorCode,
    readonly status?: number,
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
}

interface Token {
  readonly installationId: number;
  readonly text: string;
  readonly expiresAt: number;
}

const CREATED = 201;
/** Far above the 15 seconds of a request with its repetitions, so no token ends on its way. */
const RENEW_BEFORE_END_MS = 5 * 60_000;

/** GitHub sends more fields. Nothing checks the form of the token, because GitHub changes it. */
const answerSchema = z.looseObject({
  token: z.string().min(1),
  expires_at: z.iso.datetime({ offset: true }),
  permissions: z.record(z.string(), z.string()),
});

/** The tokens of the one installation. They exist only in the memory of `worker` (ADR-0002). */
export function createInstallationTokens(options: TokenOptions): InstallationTokens {
  const { database, now = Date.now } = options;
  let held: Token | undefined;
  let pending: Promise<Token> | undefined;

  const isUsable = ({ expiresAt }: Token) => expiresAt - RENEW_BEFORE_END_MS > now();

  async function renew(installationId: number): Promise<Token> {
    const token = await requestToken(options, installationId, now());
    if (!isUsable(token)) throw new TokenError("invalid_answer");
    return token;
  }

  return {
    async get() {
      // The status is read last, so a check that finds too much during a request stops its token too.
      for (;;) {
        const installationId = await readInstallation(database);
        if (held?.installationId === installationId && isUsable(held)) return held.text;
        pending ??= renew(installationId).finally(() => {
          pending = undefined;
        });
        held = await pending;
      }
    },
  };
}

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
  now: number,
): Promise<Token> {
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
  if (response.status !== CREATED) throw new TokenError("refused", response.status);

  // The errors of both parsers are dropped, because they can quote the answer.
  const answer = answerSchema.safeParse(await response.json().catch(() => undefined)).data;
  if (!answer) throw new TokenError("invalid_answer");
  if (!hasOnlyReadPermissions(answer.permissions)) throw new TokenError("wrong_permissions");
  return { installationId, text: answer.token, expiresAt: Date.parse(answer.expires_at) };
}
