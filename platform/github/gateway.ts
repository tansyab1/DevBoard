import "server-only";
import { createHash } from "node:crypto";
import { Octokit } from "@octokit/core";
import type { z } from "zod";
import type { Config } from "@/platform/config";
import type { Database } from "@/platform/db";
import type { apps } from "@/platform/db/schema";
import {
  OutboundError,
  type OutboundErrorCode,
  type OutboundFetch,
} from "@/platform/http/outbound";
import type { Logger } from "@/platform/logging";
import type { RateLimitResource } from "@/platform/metrics/labels";
import { createBreaker } from "./breaker";
import { createBudget } from "./budget";
import { createPauseRecorder, createProbe } from "./probe";
import {
  graphqlErrorTypes,
  readLimitNumbers,
  readNextPage,
  readRateLimitHit,
  readRequestId,
  type LimitNumbers,
  type RateLimitHit,
} from "./schemas";
import type { InstallationTokens } from "./tokens";
import { conditionalHeaders, readValidator, type Validator } from "./validators";

// --- Requests ------------------------------------------------------------------------------------

/**
 * Why a request is sent. It decides which share of the budget pays (ADR-0005) and whether a failure
 * starts a test of the breaker (R-032).
 */
export type Purpose =
  | "scheduled"
  /** Also the attempts after the failures 1 to 4 of an app (R-032 rule 7). */
  | "webhook"
  | "manual"
  | "import"
  /** Requests without a repository: installation, token, list of repositories. */
  | "reconcile"
  | "enrich"
  | "star_history"
  /** A test request of the breaker. */
  | "probe"
  /** Giving a token back after "Delete all data". */
  | "revoke";

const SYNC_PURPOSES: ReadonlySet<Purpose> = new Set<Purpose>([
  "scheduled",
  "webhook",
  "manual",
  "import",
  "reconcile",
]);

export interface Repository {
  /** Not known before the import. */
  readonly appId?: string;
  readonly owner: string;
  readonly name: string;
}

interface CommonRequest<T> {
  readonly purpose: Purpose;
  /** The part of the answer that is used. An answer of another form fails with `invalid_response`. */
  readonly schema: z.ZodType<T>;
  /** Fills `{owner}` and `{repo}` of a route, or the variables `owner` and `name` of a query. */
  readonly repository?: Repository;
  /** `false` for an app with 3 or more failures in a row. Changes are never repeated. */
  readonly mayRetry?: boolean;
  readonly signal?: AbortSignal | undefined;
}

export interface RestRequest<T = unknown> extends CommonRequest<T> {
  /** A fixed text with placeholders, because it is logged: `GET /repos/{owner}/{repo}/issues`. */
  readonly route: `${"GET" | "POST" | "DELETE"} /${string}`;
  /** Values of the other placeholders. The rest goes into the query, or into the body of a `POST`. */
  readonly parameters?: Readonly<Record<string, unknown>>;
  /** Asks for the data only if it has changed since. */
  readonly validator?: Validator | null | undefined;
  /** A JWT of the App, or a token to revoke. Without it, the token of the installation is used. */
  readonly credential?: string;
}

export interface GraphqlRequest<T = unknown> extends CommonRequest<T> {
  /** The name of the operation in `query`. It is logged. */
  readonly operation: string;
  /** Never a mutation: a query may be sent again. */
  readonly query: string;
  readonly variables?: Readonly<Record<string, unknown>>;
  /** The points that it is expected to cost. */
  readonly cost?: number;
}

export type GithubRequest = RestRequest | GraphqlRequest;

export interface Changed<T> {
  readonly isChanged: true;
  readonly data: T;
  readonly validator: Validator;
  /** Parameters to add to the request for the next page. `null` on the last one. */
  readonly nextPage: Readonly<Record<string, string>> | null;
}
/** GitHub answered `304`. What is stored is still right, and so is its validator. */
export interface Unchanged {
  readonly isChanged: false;
}

export interface GithubGateway {
  /** Fails with `GatewayError`, `TokenError`, or the reason of `signal`. So does `graphql`. */
  rest<T>(request: RestRequest<T> & { readonly validator?: undefined }): Promise<Changed<T>>;
  rest<T>(request: RestRequest<T>): Promise<Changed<T> | Unchanged>;
  /** The `data` of the answer. An answer with errors fails, even if it has data too. */
  graphql<T>(request: GraphqlRequest<T>): Promise<T>;
}

// --- Errors --------------------------------------------------------------------------------------

export type GatewayErrorCode =
  /** DevBoard's own budget has no room. Nothing was sent. */
  | "no_budget"
  /** GitHub's limit: in this answer, or in an earlier one, and then nothing was sent. */
  | "rate_limited"
  /** The breaker is open, or this failure opened it. */
  | "github_unavailable"
  | "network"
  | "timeout"
  /** `5xx` */
  | "server_error"
  | "unauthorized"
  | "forbidden"
  | "not_found"
  /** Another `4xx`, such as `422`. */
  | "refused"
  | "invalid_response"
  | "graphql_errors"
  /** DevBoard built a wrong request. */
  | "invalid_request";

/**
 * Holds codes, numbers and times only. The errors of Octokit are dropped, because they hold the whole
 * request and answer, and their message is a text of GitHub.
 *
 * `no_budget`, `rate_limited` and `github_unavailable` are no failure of the app that was asked for.
 */
export class GatewayError extends Error {
  override readonly name = "GatewayError";
  readonly status: number | undefined;
  /** When the next request may leave, if that is known. */
  readonly expectedAt: Date | undefined;
  /** Types of the GraphQL errors, such as `NOT_FOUND`. */
  readonly errorTypes: readonly string[];

  constructor(
    readonly code: GatewayErrorCode,
    details: {
      readonly status?: number;
      readonly expectedAt?: Date | undefined;
      readonly errorTypes?: readonly string[];
      readonly cause?: OutboundError;
    } = {},
  ) {
    super(`Request to GitHub failed: ${code}`, details.cause && { cause: details.cause });
    this.status = details.status;
    this.expectedAt = details.expectedAt;
    this.errorTypes = details.errorTypes ?? [];
  }
}

// --- Parts ---------------------------------------------------------------------------------------

/** What the parts may know about a request. */
export interface RequestInfo {
  readonly purpose: Purpose;
  readonly resource: RateLimitResource;
  readonly cost: number;
  readonly repository: Repository | undefined;
}

export type Outcome =
  /** The breaker stopped it, so its cost is given back. */
  | { readonly isSent: false }
  | {
      readonly isSent: true;
      /** `null`: no answer came. A `304` is free. */
      readonly status: number | null;
      readonly numbers: LimitNumbers | null;
      readonly hit: RateLimitHit | null;
    };

export type Reservation =
  | {
      readonly isGranted: true;
      /** Called exactly once, before the next attempt. */
      readonly settle: (outcome: Outcome) => Promise<void>;
    }
  | {
      readonly isGranted: false;
      /** `budget`: no room under the cap. `rate_limit`: GitHub asked for a pause. */
      readonly reason: "budget" | "rate_limit";
      readonly expectedAt?: Date;
    };

/** DevBoard's share of GitHub's limits, and the pauses that GitHub asks for (R-037). */
export interface Budget {
  /** May wait, to keep the pace. */
  readonly reserve: (request: RequestInfo) => Promise<Reservation>;
}

export interface Suspicion {
  readonly request: GithubRequest;
  /** When the first failed attempt of the request started. The date in milliseconds. */
  readonly failedAt: number;
}

/** Tells an outage of GitHub from a broken repository (R-032). */
export interface Breaker {
  /** Whether a request may leave now. Test requests (`probe`) may, also while it is open. */
  readonly admit: (request: RequestInfo) => boolean;
  /** A sync request got no answer, also not to its retries. Ends when the test has a result. */
  readonly test: (suspicion: Suspicion) => Promise<"closed" | "open">;
}

/** An app that a test could ask. The breaker chooses the healthy ones. */
export type ProbeApp = Repository &
  Readonly<
    Pick<typeof apps.$inferSelect, "visibility" | "lastSyncedAt" | "consecutiveFailures">
  > & { readonly appId: string };

/** Sends the test requests of the breaker, once and without retries. */
export interface Probe {
  readonly apps: () => Promise<readonly ProbeApp[]>;
  /** The same request for another repository, or without one, again. `true`: GitHub answered. */
  readonly ask: (request: GithubRequest, repository?: Repository) => Promise<boolean>;
  readonly askRateLimit: () => Promise<boolean>;
}

/** Writes `sync_pauses`. */
export interface PauseRecorder {
  readonly started: (
    kind: "outage" | "outage_partial" | "rate_limit",
    startedAt: Date,
  ) => Promise<void>;
  /** The open `outage` is one of the kind `outage_partial`. */
  readonly becamePartial: () => Promise<void>;
  readonly ended: (kind: "outage" | "rate_limit", endedAt: Date) => Promise<void>;
}

export interface GatewayClock {
  /** The date in milliseconds. */
  readonly now: () => number;
  /** Rejects when the signal comes first. */
  readonly wait: (ms: number, signal?: AbortSignal) => Promise<void>;
}

/** What each part gets. */
export interface PartOptions {
  readonly database: Database;
  readonly clock: GatewayClock;
  /** From 0 to below 1. */
  readonly random: () => number;
  readonly log: Logger;
  /** Called when a pause is over, so that the tick runs at once. */
  readonly onResume: () => void;
}

export type CreatePauseRecorder = (options: PartOptions) => PauseRecorder;
export type CreateProbe = (
  options: PartOptions & {
    /** One attempt of a request. Its purpose must be `probe`, so that its failure starts no test. */
    readonly send: (request: GithubRequest) => Promise<unknown>;
  },
) => Probe;
export type CreateBudget = (options: PartOptions & { readonly pauses: PauseRecorder }) => Budget;
export type CreateBreaker = (
  options: PartOptions & { readonly pauses: PauseRecorder; readonly probe: Probe },
) => Breaker;

export interface GatewayParts {
  readonly createPauseRecorder: CreatePauseRecorder;
  readonly createProbe: CreateProbe;
  readonly createBudget: CreateBudget;
  readonly createBreaker: CreateBreaker;
}

export interface GatewayOptions extends PartOptions {
  readonly config: Pick<Config<"worker">, "githubApiUrl">;
  readonly fetch: OutboundFetch;
  readonly tokens: InstallationTokens;
}

// --- Rules ---------------------------------------------------------------------------------------

interface FailureRule {
  /** A code, or the status of a `5xx`. */
  readonly failure: GatewayErrorCode | number;
  readonly isRetried: boolean;
}

/**
 * The failures that can be an outage of GitHub (R-032), and which of them are retried (NR-005). The first
 * row that fits decides. Every other failure is an answer of GitHub, and is never retried.
 */
const OUTAGE_FAILURES: readonly FailureRule[] = [
  { failure: "network", isRetried: true },
  { failure: 502, isRetried: true },
  { failure: 503, isRetried: true },
  { failure: 504, isRetried: true },
  { failure: "server_error", isRetried: false },
  { failure: "timeout", isRetried: false },
];
const MAX_RETRIES = 2;
const FIRST_RETRY_MS = 1_000;

const ruleOf = (error: unknown): FailureRule | undefined =>
  error instanceof GatewayError
    ? OUTAGE_FAILURES.find(({ failure }) => failure === error.code || failure === error.status)
    : undefined;

/** Whether a failure can be an outage: a network error, a timeout or a `5xx` (R-032). */
export const isOutageFailure = (error: unknown): boolean => ruleOf(error) !== undefined;

/** Doubles each time. The random half keeps requests that failed together from coming back together. */
const retryDelay = (retry: number, random: number): number =>
  FIRST_RETRY_MS * 2 ** (retry - 1) * (0.5 + random / 2);

const OUTBOUND_CODES: Readonly<Record<OutboundErrorCode, GatewayErrorCode>> = {
  network: "network",
  timeout: "timeout",
  too_large: "invalid_response",
  redirect_refused: "invalid_response",
  too_many_redirects: "invalid_response",
  not_allowed: "invalid_request",
  invalid_request: "invalid_request",
};

const REDIRECTION = 300;
const NOT_MODIFIED = 304;
const CLIENT_ERROR = 400;
const UNAUTHORIZED = 401;
const SERVER_ERROR = 500;
const CODES_BY_STATUS: Readonly<Partial<Record<number, GatewayErrorCode>>> = {
  [UNAUTHORIZED]: "unauthorized",
  403: "forbidden",
  404: "not_found",
};

/** Why a status is no success, or nothing. */
function codeOf(status: number): GatewayErrorCode | undefined {
  if (status >= SERVER_ERROR) return "server_error";
  if (status >= CLIENT_ERROR) return CODES_BY_STATUS[status] ?? "refused";
  // The outbound module follows redirects, so one that arrives here has no address.
  return status >= REDIRECTION ? "invalid_response" : undefined;
}

// --- One attempt ---------------------------------------------------------------------------------

const API_HEADERS = {
  accept: "application/vnd.github+json",
  "user-agent": "DevBoard",
  "x-github-api-version": "2026-03-10",
};
/** Octokit would print the address of an endpoint that will end. */
const SILENT = { warn: () => {} };

interface Received {
  readonly response: Response;
  /** Not checked. */
  readonly data: unknown;
}
/** What came back: an answer, or the reason why there is none. */
type Sent = Received | { readonly response?: undefined; readonly error: unknown };

/** A request of either kind, in the form that all steps use. */
interface Call<T> {
  readonly request: GithubRequest;
  readonly info: RequestInfo;
  readonly route: string;
  readonly parameters: Readonly<Record<string, unknown>>;
  readonly headers: Readonly<Record<string, string>>;
  readonly isRead: boolean;
  readonly credential: string | undefined;
  /** Checks an answer that is a success, or a `304`. Fails with `GatewayError`. */
  readonly read: (received: Received) => T;
}

const isRest = (request: GithubRequest): request is RestRequest => "route" in request;

function restCall<T>(request: RestRequest<T>): Call<Changed<T> | Unchanged> {
  const { purpose, route, repository, parameters, validator, credential, schema } = request;
  const headers = validator ? conditionalHeaders(validator) : {};
  return {
    request,
    info: { purpose, resource: "rest", cost: 1, repository },
    route,
    parameters: {
      ...parameters,
      ...(repository && { owner: repository.owner, repo: repository.name }),
    },
    headers,
    isRead: route.startsWith("GET "),
    credential,
    read({ response, data }) {
      const isConditional = Object.keys(headers).length > 0;
      if (response.status === NOT_MODIFIED && isConditional) return { isChanged: false };
      return {
        isChanged: true,
        data: check(schema, response, data),
        validator: readValidator(response.headers),
        nextPage: readNextPage(response.headers),
      };
    },
  };
}

function graphqlCall<T>(request: GraphqlRequest<T>): Call<T> {
  const { purpose, operation, query, repository, variables, cost = 1, schema } = request;
  return {
    request,
    info: { purpose, resource: "graphql", cost, repository },
    route: "POST /graphql",
    parameters: {
      query,
      operationName: operation,
      variables: {
        ...variables,
        ...(repository && { owner: repository.owner, name: repository.name }),
      },
    },
    headers: {},
    isRead: true,
    credential: undefined,
    read({ response, data }) {
      const errorTypes = graphqlErrorTypes(data);
      if (errorTypes) {
        throw new GatewayError("graphql_errors", { status: response.status, errorTypes });
      }
      return check(schema, response, (data as { data?: unknown } | null)?.data);
    },
  };
}

/** The error of the schema is dropped, because it can quote the answer. */
function check<T>(schema: z.ZodType<T>, { status }: Response, data: unknown): T {
  const result = status < REDIRECTION ? schema.safeParse(data) : undefined;
  if (!result?.success) throw new GatewayError("invalid_response", { status });
  return result.data;
}

/** Sends one request. Never fails: the budget must hear of every request that left. */
async function send(
  octokit: Octokit,
  outbound: OutboundFetch,
  call: Call<unknown>,
  token: string,
): Promise<Sent> {
  const { signal } = call.request;
  // Kept here, because Octokit loses the answer if it cannot read its content type.
  const kept: { response?: Response } = {};
  const fetch: OutboundFetch = async (url, init) => {
    kept.response = await outbound(url, init);
    return kept.response;
  };
  try {
    const answer: { data: unknown } = await octokit.request(call.route, {
      ...call.parameters,
      headers: { ...API_HEADERS, ...call.headers, authorization: `Bearer ${token}` },
      request: { fetch, signal, log: SILENT },
    });
    // Octokit has just read it.
    return { response: kept.response as Response, data: answer.data };
  } catch (error) {
    // Octokit throws for every status from 304 on. Its error must not leave this function.
    const { response, cause } = error as { response?: { data?: unknown }; cause?: unknown };
    if (kept.response) return { response: kept.response, data: response?.data };
    if (signal?.aborted) return { error: signal.reason };
    // The outbound module fails with nothing else. A text of another error could hold anything.
    if (!(cause instanceof OutboundError)) return { error: new GatewayError("network") };
    return { error: new GatewayError(OUTBOUND_CODES[cause.code], { cause }) };
  }
}

function outcomeOf(sent: Sent, resource: RateLimitResource, now: number) {
  if (!sent.response) return { isSent: true, status: null, numbers: null, hit: null } as const;
  const { response, data } = sent;
  return {
    isSent: true,
    status: response.status,
    numbers: readLimitNumbers(response.headers, resource),
    hit: readRateLimitHit(response, data, now),
  } as const;
}

/** The checked answer, or the error that the caller gets. */
type Result<T> = { readonly value: T } | { readonly error: unknown };

function resultOf<T>(call: Call<T>, sent: Sent, hit: RateLimitHit | null): Result<T> {
  if (!sent.response) return sent;
  const { status } = sent.response;
  if (hit) {
    const expectedAt = hit.retryAt === null ? undefined : new Date(hit.retryAt);
    return { error: new GatewayError("rate_limited", { status, expectedAt }) };
  }
  const code = status === NOT_MODIFIED ? undefined : codeOf(status);
  if (code) return { error: new GatewayError(code, { status }) };
  try {
    return { value: call.read(sent) };
  } catch (error) {
    return { error };
  }
}

function logEnd(log: Logger, call: Call<unknown>, sent: Sent, result: Result<unknown>, ms: number) {
  const { request, info, route } = call;
  const error = "error" in result ? result.error : undefined;
  const fields = {
    route,
    operation: isRest(request) ? undefined : request.operation,
    purpose: info.purpose,
    appId: info.repository?.appId,
    status: sent.response?.status,
    code: error instanceof GatewayError ? error.code : undefined,
    durationMs: ms,
    githubRequestId: sent.response && readRequestId(sent.response.headers),
  };
  if ("error" in result) log.warn("Request to GitHub failed", fields);
  else log.info("GitHub answered", fields);
}

// --- Gateway -------------------------------------------------------------------------------------

const PARTS: GatewayParts = { createPauseRecorder, createProbe, createBudget, createBreaker };
/** Many more than can be in use at once. */
const REMEMBERED_TOKENS = 100;

/**
 * Calls `drop()` once for each token that GitHub refuses, although many requests can use the same one.
 * It remembers a hash, so that no token stays in memory here after `drop()`.
 */
function createTokenRefusal(tokens: InstallationTokens): (token: string) => void {
  let refused: readonly string[] = [];
  return (token) => {
    const hash = createHash("sha256").update(token).digest("base64");
    if (refused.includes(hash)) return;
    refused = [...refused, hash].slice(-REMEMBERED_TOKENS);
    // The memory is empty at once. The promise never rejects, and what it gives is no longer needed.
    void tokens.drop();
  };
}

/** The only way to GitHub's API for the worker (ADR-0005). There is one for the whole process. */
export function createGateway(options: GatewayOptions, parts: GatewayParts = PARTS): GithubGateway {
  const { config, clock, random, log, tokens, fetch } = options;
  const octokit = new Octokit({ baseUrl: config.githubApiUrl });
  const refuse = createTokenRefusal(tokens);
  const pauses = parts.createPauseRecorder(options);
  const budget = parts.createBudget({ ...options, pauses });
  const probe = parts.createProbe({
    ...options,
    send: (request) => (isRest(request) ? run(restCall(request)) : run(graphqlCall(request))),
  });
  const breaker = parts.createBreaker({ ...options, pauses, probe });

  /** One request that leaves, or none. */
  async function attempt<T>(call: Call<T>, token: string): Promise<T> {
    const reservation = await budget.reserve(call.info);
    if (!reservation.isGranted) {
      const { reason, expectedAt } = reservation;
      throw new GatewayError(reason === "budget" ? "no_budget" : "rate_limited", { expectedAt });
    }
    if (!breaker.admit(call.info)) {
      await reservation.settle({ isSent: false });
      throw new GatewayError("github_unavailable");
    }
    const startedAt = clock.now();
    const sent = await send(octokit, fetch, call, token);
    const outcome = outcomeOf(sent, call.info.resource, clock.now());
    const result = resultOf(call, sent, outcome.hit);
    logEnd(log, call, sent, result, clock.now() - startedAt);
    if (outcome.status === UNAUTHORIZED && call.credential === undefined) refuse(token);
    await reservation.settle(outcome);
    if ("error" in result) throw result.error;
    return result.value;
  }

  /** A request with its retries, and with the test of the breaker if all of them fail. */
  async function run<T>(call: Call<T>): Promise<T> {
    const { request, info, isRead } = call;
    let failedAt: number | undefined;
    for (let retry = 1; ; retry++) {
      // Asked for before the reservation, because a new token is a request of its own.
      const token = call.credential ?? (await tokens.get());
      const startedAt = clock.now();
      try {
        return await attempt(call, token);
      } catch (error) {
        const rule = ruleOf(error);
        if (!rule) throw error;
        failedAt ??= startedAt;
        const { mayRetry = true, signal } = request;
        if (rule.isRetried && isRead && mayRetry && retry <= MAX_RETRIES) {
          await clock.wait(retryDelay(retry, random()), signal);
          continue;
        }
        const isSuspicious = SYNC_PURPOSES.has(info.purpose);
        if (isSuspicious && (await breaker.test({ request, failedAt })) === "open") {
          throw new GatewayError("github_unavailable");
        }
        throw error;
      }
    }
  }

  return {
    // Without a validator, `read` never gives `Unchanged`.
    rest: <T>(request: RestRequest<T>) => run(restCall(request)) as Promise<Changed<T>>,
    graphql: (request) => run(graphqlCall(request)),
  };
}
