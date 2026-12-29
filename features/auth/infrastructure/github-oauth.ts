import "server-only";
import * as oauth from "oauth4webapi";
import { z } from "zod";
import { allowedAvatar } from "@/lib/github-addresses";
import type { Config } from "@/platform/config";
import { createOutboundFetch, OutboundError } from "@/platform/http/outbound";
import type { Logger } from "@/platform/logging";
import type { Identification } from "../application/sign-in";
import { loginSchema, type Attempt, type GithubAnswer } from "../domain/attempt";
import type { OwnerAccount } from "../domain/session";

type GithubConfig = Pick<
  Config<"web">,
  | "appUrl"
  | "environment"
  | "githubApiUrl"
  | "githubWebUrl"
  | "githubClientId"
  | "githubClientSecret"
>;

/** ADR-0005 names the version. */
const API_HEADERS = {
  accept: "application/vnd.github+json",
  "user-agent": "DevBoard",
  "x-github-api-version": "2026-03-10",
};
const OK = 200;
const NO_CONTENT = 204;

/** GitHub sends more fields. An ID that is a text or too large for a number is refused. */
const userSchema = z.looseObject({
  id: z.int().positive(),
  login: loginSchema,
  // Only for show, so a strange one is left out and keeps nobody from signing in.
  name: z
    .string()
    .regex(/^\P{Cc}{1,255}$/u)
    .nullable()
    .catch(null),
  avatar_url: z.string().transform(allowedAvatar).nullable().catch(null),
});
const tokenSchema = z.looseObject({ access_token: z.string().min(1) });

const callbackOf = (appUrl: string): string => `${appUrl}/auth/github/callback`;

/**
 * A new attempt, and the page of GitHub where the browser goes to agree. With `choosesAccount`, GitHub shows
 * its account picker first. Without it, GitHub agrees at once for the account that is signed in there.
 */
export async function beginSignIn(
  { appUrl, githubWebUrl, githubClientId }: GithubConfig,
  { choosesAccount }: { readonly choosesAccount: boolean },
): Promise<{ readonly attempt: Attempt; readonly address: string }> {
  const attempt = {
    state: oauth.generateRandomState(),
    verifier: oauth.generateRandomCodeVerifier(),
  };
  const query = new URLSearchParams({
    client_id: githubClientId,
    redirect_uri: callbackOf(appUrl),
    state: attempt.state,
    code_challenge: await oauth.calculatePKCECodeChallenge(attempt.verifier),
    code_challenge_method: "S256",
    ...(choosesAccount && { prompt: "select_account" }),
  });
  return { attempt, address: `${githubWebUrl}/login/oauth/authorize?${query}` };
}

/**
 * Asks GitHub who signed in. The user token exists only in here: it is used for one request and then
 * revoked, whatever that request gave (ADR-0002). Never throws, and logs codes only.
 */
export async function identify(
  config: GithubConfig,
  answer: GithubAnswer,
  log: Logger,
): Promise<Identification> {
  try {
    return { account: await readAccount(config, answer, log) };
  } catch (error) {
    const code = codeOf(error);
    log.warn("GitHub did not say who signed in", { code }, error);
    return { refusal: code === "timeout" ? "github_timeout" : "github_error" };
  }
}

async function readAccount(
  config: GithubConfig,
  { code, state, verifier }: GithubAnswer,
  log: Logger,
): Promise<OwnerAccount> {
  const { appUrl, environment, githubWebUrl, githubClientId, githubClientSecret } = config;
  const outbound = createOutboundFetch(config);
  const server = {
    issuer: githubWebUrl,
    token_endpoint: `${githubWebUrl}/login/oauth/access_token`,
  };
  const client = { client_id: githubClientId };

  const response = await oauth.authorizationCodeGrantRequest(
    server,
    client,
    oauth.ClientSecretPost(githubClientSecret),
    oauth.validateAuthResponse(server, client, new URLSearchParams({ code, state }), state),
    callbackOf(appUrl),
    verifier,
    {
      [oauth.customFetch]: outbound,
      // Only the fake GitHub has an http address. `platform/config` refuses one in production.
      [oauth.allowInsecureRequests]: environment !== "production",
      headers: { accept: "application/json" },
    },
  );
  // Read before the checks below, so that a token in an answer that they refuse is revoked too.
  const issued = tokenSchema.safeParse(await jsonOf(response.clone())).data?.access_token;
  try {
    const { access_token } = await oauth.processAuthorizationCodeResponse(server, client, response);
    const answer = await outbound(`${config.githubApiUrl}/user`, {
      headers: { ...API_HEADERS, authorization: `Bearer ${access_token}` },
      redirect: "error",
    });
    if (answer.status !== OK) throw new Error("GitHub refused to say who signed in");
    const { id, login, name, avatar_url } = userSchema.parse(await answer.json());
    return { githubUserId: id, login, displayName: name, avatarUrl: avatar_url };
  } finally {
    if (issued !== undefined) await revoke(config, issued, log);
  }
}

/** Why a request failed, without a word of the answer. */
const codeOf = (error: unknown) =>
  error instanceof OutboundError ? error.code : ("invalid_answer" as const);

const jsonOf = (response: Response): Promise<unknown> => response.json().catch(() => undefined);

/** A failure does not stop the sign-in: the token is forgotten and ends within 8 hours (ADR-0003). */
async function revoke(config: GithubConfig, token: string, log: Logger): Promise<void> {
  const { githubApiUrl, githubClientId, githubClientSecret } = config;
  const credentials = Buffer.from(`${githubClientId}:${githubClientSecret}`).toString("base64");
  const address = `${githubApiUrl}/applications/${encodeURIComponent(githubClientId)}/token`;
  try {
    const { status } = await createOutboundFetch(config)(address, {
      method: "DELETE",
      headers: {
        ...API_HEADERS,
        authorization: `Basic ${credentials}`,
        "content-type": "application/json",
      },
      body: JSON.stringify({ access_token: token }),
    });
    if (status !== NO_CONTENT) {
      log.warn("GitHub did not revoke a user token", { code: "refused", status });
    }
  } catch (error) {
    log.warn("GitHub did not revoke a user token", { code: codeOf(error) }, error);
  }
}
