import type { z } from "zod";
import type { Config } from "@/platform/config";
import type { Database } from "@/platform/db";
import type { apps } from "@/platform/db/schema";
import type { OutboundError, OutboundFetch } from "@/platform/http/outbound";
import type { Logger } from "@/platform/logging";
import type { RateLimitResource } from "@/platform/metrics/labels";
import type { LimitNumbers, RateLimitHit } from "./schemas";
import type { InstallationTokens } from "./tokens";
import type { Validator } from "./validators";

/** What the gateway, its parts and its callers know of each other. Import it from `gateway.ts`. */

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

export const SYNC_PURPOSES: ReadonlySet<Purpose> = new Set<Purpose>([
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
  /**
   * Values of the other placeholders. The rest goes into the query, or into the body of a `POST`. Names
   * that steer Octokit, such as `url`, are refused.
   */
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
  /** The breaker is open: this failure, or an earlier one, got no answer in its test either. */
  | "github_unavailable"
  /** It can be an outage or not: the test of this failure could not be made. The breaker stays as it is. */
  | "not_tested"
  | "network"
  | "timeout"
  /** `5xx` */
  | "server_error"
  /** `401` to a credential of the request itself. */
  | "unauthorized"
  /** `401` to the token of the installation. It is dropped, and the next request gets a new one. */
  | "token_refused"
  | "forbidden"
  | "not_found"
  /** Another `4xx`, such as `422`. */
  | "refused"
  | "invalid_response"
  | "graphql_errors"
  /** DevBoard built a wrong request. */
  | "invalid_request";

/** Pauses, and what is wrong with the connection. */
const CODES_WITHOUT_APP: ReadonlySet<GatewayErrorCode> = new Set<GatewayErrorCode>([
  "no_budget",
  "rate_limited",
  "github_unavailable",
  "not_tested",
  "token_refused",
]);

/**
 * Holds codes, numbers and times only. The errors of Octokit are dropped, because they hold the whole
 * request and answer, and their message is a text of GitHub.
 */
export class GatewayError extends Error {
  override readonly name = "GatewayError";
  readonly status: number | undefined;
  /** When the next request may leave, if that is known. */
  readonly expectedAt: Date | undefined;
  /** Types of the GraphQL errors, such as `NOT_FOUND`. */
  readonly errorTypes: readonly string[];
  /**
   * Whether it counts as a failure of the app that was asked for (R-032). `no_budget`, `rate_limited`,
   * `github_unavailable`, `not_tested` and `token_refused` do not. Neither does a failure of a request without
   * a repository, such as one for a token (rule 10), or of one that is no sync request (rule 11).
   */
  readonly isAppFailure: boolean;

  constructor(
    readonly code: GatewayErrorCode,
    details: {
      readonly status?: number | undefined;
      readonly expectedAt?: Date | undefined;
      readonly errorTypes?: readonly string[];
      readonly cause?: OutboundError | undefined;
      readonly isAppFailure?: boolean;
    } = {},
  ) {
    super(`Request to GitHub failed: ${code}`, details.cause && { cause: details.cause });
    this.status = details.status;
    this.expectedAt = details.expectedAt;
    this.errorTypes = details.errorTypes ?? [];
    this.isAppFailure = details.isAppFailure ?? !CODES_WITHOUT_APP.has(code);
  }
}

// --- Parts ---------------------------------------------------------------------------------------

/** GitHub counts it on no limit. */
export const FREE_ROUTE = "GET /rate_limit";

/** What the parts may know about a request. */
export interface RequestInfo {
  readonly purpose: Purpose;
  readonly resource: RateLimitResource;
  readonly cost: number;
  readonly repository: Repository | undefined;
}

export type Outcome =
  /** It did not leave, for example because the breaker stopped it. Its cost is given back. */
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

export type TokenAdmission =
  | {
      readonly isGranted: true;
      /** GitHub refused the request for a token because of a limit. */
      readonly hitLimit: (hit: RateLimitHit) => Promise<void>;
    }
  | Extract<Reservation, { isGranted: false }>;

/** DevBoard's share of GitHub's limits, and the pauses that GitHub asks for (R-037). */
export interface Budget {
  /** May wait, to keep the pace. The signal ends the wait: the caller no longer wants the request. */
  readonly reserve: (request: RequestInfo, signal?: AbortSignal) => Promise<Reservation>;
  /**
   * Asked before each request for a token: none may leave during a pause, also one from before a restart. It
   * is not counted, because the JWT of the App has a limit of its own. A budget of a test may leave it out.
   */
  readonly admitToken?: () => Promise<TokenAdmission>;
}

export interface Suspicion {
  /** After a failed request for a token, one without a repository. To repeat it asks for a token. */
  readonly request: GithubRequest;
  /** When the first failed attempt of the request started. The date in milliseconds. */
  readonly failedAt: number;
}

export type TestEnd = "closed" | "open" | "not_tested";

/** Tells an outage of GitHub from a broken repository (R-032). */
export interface Breaker {
  /**
   * Whether a request may leave now. Test requests (`probe`) may, also while it is open. Asked before the
   * token is, and once more after the reservation, because that can wait.
   */
  readonly admit: (request: RequestInfo) => boolean;
  /**
   * A sync request got no answer, also not to its retries. `open`: the test got none either, or a pause
   * began meanwhile. `not_tested`: nobody could be asked, and there is no pause. Both are no failure of the
   * app.
   */
  readonly test: (suspicion: Suspicion) => Promise<TestEnd>;
}

/** An app that a test could ask. The breaker chooses the healthy ones. */
export type ProbeApp = Repository &
  Readonly<
    Pick<typeof apps.$inferSelect, "visibility" | "lastSyncedAt" | "consecutiveFailures">
  > & { readonly appId: string };

/** Sends the test requests of the breaker, once and without retries. */
export interface Probe {
  readonly apps: () => Promise<readonly ProbeApp[]>;
  /**
   * The same request for another repository, or without one, again. `true`: GitHub answered. Fails if nobody
   * could be asked. The signal of the request, or the one here, ends it.
   */
  readonly ask: (request: GithubRequest, repository?: Repository) => Promise<boolean>;
  readonly askRateLimit: (signal?: AbortSignal) => Promise<boolean>;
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
    /**
     * Sends a request once, always as `probe`, so that its failure starts no test. `onSent` is called when
     * it leaves, after the token and the budget.
     */
    readonly send: (request: GithubRequest, onSent?: () => void) => Promise<unknown>;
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
