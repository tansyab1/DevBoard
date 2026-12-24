/**
 * What stands between a request and its answer at GitHub: primary and secondary limits, conditional
 * requests, and the faults that a test asks for.
 *
 * Sources, read on 2026-12-24:
 * - https://docs.github.com/en/rest/using-the-rest-api/rate-limits-for-the-rest-api
 * - https://docs.github.com/en/rest/using-the-rest-api/best-practices-for-using-the-rest-api
 * - https://docs.github.com/en/rest/using-the-rest-api/troubleshooting-the-rest-api
 *
 * Not documented, so T-136 compares it: the texts of the refusals, the length of `retry-after`,
 * whether a refused request counts, and whether an ETag depends on the token.
 */
import { createHash, randomBytes } from "node:crypto";
import type { IncomingHttpHeaders, IncomingMessage, ServerResponse } from "node:http";
import { z } from "zod";

const SECOND = 1_000;
const MINUTE = 60 * SECOND;
const HOUR = 60 * MINUTE;

/** Milliseconds since 1970 on the clock of the fake, which a test can move forward. */
export type Now = () => number;

export interface Answer {
  readonly status: number;
  readonly headers?: Readonly<Record<string, string>> | undefined;
  /** Text is sent as it is, everything else as JSON. */
  readonly body?: unknown;
  /** When the content last changed, for `last-modified`. */
  readonly modifiedAt?: number;
}

/** An error in the form `basic-error` of GitHub's OpenAPI description. */
export const problem = (
  status: number,
  message: string,
  headers: Record<string, string> = {},
): Answer => ({
  status,
  headers,
  body: { message, documentation_url: "https://docs.github.com/rest", status: String(status) },
});

// --- Reading and answering -----------------------------------------------------------------------

const LARGEST_BODY = 1_048_576;

/** A request that ends early with this answer. */
export class Refusal extends Error {
  readonly answer: Answer;
  constructor(answer: Answer) {
    super("refused");
    this.answer = answer;
  }
}

export async function readBody(request: IncomingMessage): Promise<string> {
  const chunks: Buffer[] = [];
  let size = 0;
  for await (const chunk of request as AsyncIterable<Buffer>) {
    size += chunk.length;
    if (size <= LARGEST_BODY) chunks.push(chunk);
  }
  if (size > LARGEST_BODY) throw new Refusal(problem(413, "The body is too large"));
  return Buffer.concat(chunks).toString();
}

export function parseBody(text: string, contentType = ""): Record<string, unknown> {
  if (text === "") return {};
  if (contentType.includes("application/x-www-form-urlencoded")) {
    return Object.fromEntries(new URLSearchParams(text));
  }
  let value: unknown;
  try {
    value = JSON.parse(text);
  } catch {
    throw new Refusal(problem(400, "Problems parsing JSON"));
  }
  const object = z.record(z.string(), z.unknown()).safeParse(value);
  if (!object.success) throw new Refusal(problem(400, "Body should be a JSON object"));
  return object.data;
}

export function send(response: ServerResponse, answer: Answer): void {
  const isText = typeof answer.body === "string";
  response.writeHead(answer.status, {
    ...(answer.body !== undefined && {
      "content-type": isText ? "text/html; charset=utf-8" : "application/json; charset=utf-8",
    }),
    "x-github-request-id": randomBytes(8).toString("hex").toUpperCase(),
    ...answer.headers,
  });
  response.end(isText ? answer.body : answer.body === undefined ? "" : JSON.stringify(answer.body));
}

// --- Limits --------------------------------------------------------------------------------------

export const RESOURCES = ["core", "graphql"] as const;
export type Resource = (typeof RESOURCES)[number];

const BASE_LIMIT = 5_000;
const HIGHEST_LIMIT = 12_500;
const EXTRA_PER_REPOSITORY = 50;
const REPOSITORIES_WITHOUT_EXTRA = 20;
export const ANONYMOUS_LIMIT = 60;
export const ACCOUNT_LIMIT = BASE_LIMIT;

/**
 * "Installations that have more than 20 repositories receive another 50 requests per hour for each
 * repository." Read as each one above 20, the lower of the two readings, as ADR-0005 does.
 */
export const installationLimit = (repositories: number): number =>
  Math.min(
    HIGHEST_LIMIT,
    BASE_LIMIT + EXTRA_PER_REPOSITORY * Math.max(0, repositories - REPOSITORIES_WITHOUT_EXTRA),
  );

interface Window {
  readonly used: number;
  readonly resetAt: number;
}
interface Request {
  /** Who pays: all tokens of one installation share a limit. */
  readonly caller: string;
  readonly resource: Resource;
  /** The hourly limit of the caller. */
  readonly limit: number;
  readonly isRead: boolean;
  /** `GET /rate_limit` costs nothing, but counts for the secondary limit. */
  readonly isFree: boolean;
}
export type Admission =
  | {
      readonly isAdmitted: true;
      /** Ends the request. A `304` gives its cost back. */
      readonly settle: (isRefunded: boolean) => Record<string, string>;
    }
  | { readonly isAdmitted: false; readonly answer: Answer };

const refusalStatus = z.union([z.literal(403), z.literal(429)]);

export const rateLimitSchema = z.strictObject({
  resource: z.enum(RESOURCES).default("core"),
  limit: z.int().positive().optional(),
  used: z.int().nonnegative().optional(),
  resetInSeconds: z.int().positive().optional(),
  refusalStatus: refusalStatus.optional(),
});
export const secondaryLimitSchema = z.strictObject({
  seconds: z.int().positive(),
  /** `false` leaves out the header `retry-after`. */
  retryAfter: z.boolean().default(true),
  refusalStatus: refusalStatus.default(403),
});
export const secondaryLimitsSchema = z.strictObject({
  concurrent: z.int().positive().optional(),
  pointsPerMinute: z.int().positive().optional(),
});

const READ_POINTS = 1;
const WRITE_POINTS = 5;
/** Documented as "wait for at least one minute"; the real length is not documented. */
const SECONDARY_SECONDS = 60;

export class RateLimits {
  readonly #now: Now;
  readonly #windows = new Map<string, Window>();
  readonly #limits = new Map<string, number>();
  readonly #points = new Map<string, readonly { at: number; points: number }[]>();
  readonly #inFlight = new Map<string, number>();
  readonly #blocks = new Map<string, z.infer<typeof secondaryLimitSchema> & { until: number }>();
  #primaryStatus: 403 | 429 = 403;
  #secondary = { concurrent: 100, pointsPerMinute: 900 };

  constructor(now: Now) {
    this.#now = now;
  }

  /** Sets the numbers of one caller, as if it had used GitHub elsewhere too. */
  set(caller: string, change: z.infer<typeof rateLimitSchema>): void {
    const key = `${caller}/${change.resource}`;
    const window = this.#window(key);
    if (change.limit !== undefined) this.#limits.set(key, change.limit);
    if (change.refusalStatus !== undefined) this.#primaryStatus = change.refusalStatus;
    this.#windows.set(key, {
      used: change.used ?? window.used,
      resetAt:
        change.resetInSeconds === undefined
          ? window.resetAt
          : this.#now() + change.resetInSeconds * SECOND,
    });
  }

  setSecondary(change: z.infer<typeof secondaryLimitsSchema>): void {
    this.#secondary = {
      concurrent: change.concurrent ?? this.#secondary.concurrent,
      pointsPerMinute: change.pointsPerMinute ?? this.#secondary.pointsPerMinute,
    };
  }

  /** Refuses the requests of every caller, or of one, for a time. */
  block(limit: z.infer<typeof secondaryLimitSchema>, caller = "*"): void {
    this.#blocks.set(caller, { ...limit, until: this.#now() + limit.seconds * SECOND });
  }

  /** The numbers of `GET /rate_limit`. */
  overview(caller: string, resource: Resource, hourly: number) {
    const key = `${caller}/${resource}`;
    const { used, resetAt } = this.#window(key);
    const limit = this.#limits.get(key) ?? hourly;
    return {
      limit,
      used,
      remaining: Math.max(0, limit - used),
      reset: Math.ceil(resetAt / SECOND),
    };
  }

  /** Reserves the cost of a request before it runs, so that two at the edge cannot both pass. */
  admit(request: Request): Admission {
    const { caller, resource, limit, isRead, isFree } = request;
    const blocked = this.#secondaryRefusal(request);
    if (blocked) return { isAdmitted: false, answer: blocked };
    if (!isFree && this.overview(caller, resource, limit).remaining === 0) {
      return {
        isAdmitted: false,
        answer: problem(
          this.#primaryStatus,
          `API rate limit exceeded for ${caller.replace(":", " ID ")}.`,
          this.#headers(request),
        ),
      };
    }

    this.#points.set(caller, [
      ...this.#recentPoints(caller),
      { at: this.#now(), points: isRead ? READ_POINTS : WRITE_POINTS },
    ]);
    this.#inFlight.set(caller, (this.#inFlight.get(caller) ?? 0) + 1);
    if (!isFree) this.#charge(request, 1);
    return {
      isAdmitted: true,
      settle: (isRefunded) => {
        this.#inFlight.set(caller, (this.#inFlight.get(caller) ?? 1) - 1);
        if (isRefunded && !isFree) this.#charge(request, -1);
        return this.#headers(request);
      },
    };
  }

  #charge({ caller, resource }: Request, cost: number): void {
    const key = `${caller}/${resource}`;
    const window = this.#window(key);
    this.#windows.set(key, { ...window, used: Math.max(0, window.used + cost) });
  }

  /** The first request after a reset starts the next hour. */
  #window(key: string): Window {
    const known = this.#windows.get(key);
    if (known && known.resetAt > this.#now()) return known;
    const next = { used: 0, resetAt: this.#now() + HOUR };
    this.#windows.set(key, next);
    return next;
  }

  #headers({ caller, resource, limit }: Request): Record<string, string> {
    const numbers = this.overview(caller, resource, limit);
    return {
      "x-ratelimit-limit": String(numbers.limit),
      "x-ratelimit-remaining": String(numbers.remaining),
      "x-ratelimit-reset": String(numbers.reset),
      "x-ratelimit-resource": resource,
      "x-ratelimit-used": String(numbers.used),
    };
  }

  #recentPoints(caller: string) {
    const start = this.#now() - MINUTE;
    return (this.#points.get(caller) ?? []).filter(({ at }) => at > start);
  }

  #secondaryRefusal(request: Request): Answer | undefined {
    const { caller, isRead } = request;
    const spent = this.#recentPoints(caller).reduce((sum, { points }) => sum + points, 0);
    const cost = isRead ? READ_POINTS : WRITE_POINTS;
    const isOver =
      (this.#inFlight.get(caller) ?? 0) >= this.#secondary.concurrent ||
      spent + cost > this.#secondary.pointsPerMinute;
    const active = this.#activeBlock(caller);
    if (!active && isOver) {
      this.block({ seconds: SECONDARY_SECONDS, retryAfter: true, refusalStatus: 403 }, caller);
    }
    const block = active ?? this.#activeBlock(caller);
    if (!block) return undefined;
    const seconds = Math.ceil((block.until - this.#now()) / SECOND);
    return problem(
      block.refusalStatus,
      "You have exceeded a secondary rate limit. Please wait a few minutes before you try again.",
      { ...this.#headers(request), ...(block.retryAfter && { "retry-after": String(seconds) }) },
    );
  }

  #activeBlock(caller: string) {
    return [this.#blocks.get("*"), this.#blocks.get(caller)].find(
      (block) => block !== undefined && block.until > this.#now(),
    );
  }
}

// --- Conditional requests ------------------------------------------------------------------------

/** The ETag of a body. With a salt, the same body has another ETag for another token. */
const etagOf = (body: unknown, salt = ""): string =>
  `"${createHash("sha256").update(salt).update(JSON.stringify(body)).digest("hex")}"`;

/** RFC 9110 §13: compares weakly, and `if-none-match` goes before `if-modified-since`. */
function isUnchanged(
  headers: { "if-none-match"?: string; "if-modified-since"?: string },
  etag: string,
  modifiedAt: number | undefined,
): boolean {
  const known = headers["if-none-match"];
  if (known !== undefined) {
    return known.split(",").some((tag) => ["*", etag].includes(tag.trim().replace(/^W\//, "")));
  }
  const since = Date.parse(headers["if-modified-since"] ?? "");
  return modifiedAt !== undefined && Math.floor(modifiedAt / SECOND) * SECOND <= since;
}

/** Adds validators to a right answer, and leaves out a body that the caller has already. */
export function withValidators(
  answer: Answer,
  { method, headers }: { readonly method: string; readonly headers: IncomingHttpHeaders },
  salt: string,
): Answer {
  if (method !== "GET" || answer.status !== 200) return answer;
  const etag = etagOf(answer.body, salt);
  const validators = {
    ...answer.headers,
    etag,
    ...(answer.modifiedAt !== undefined && {
      "last-modified": new Date(answer.modifiedAt).toUTCString(),
    }),
  };
  return isUnchanged(headers, etag, answer.modifiedAt)
    ? { status: 304, headers: validators }
    : { ...answer, headers: validators };
}

// --- Faults --------------------------------------------------------------------------------------

const oneOrMore = <T extends z.ZodType>(item: T) => z.union([item, z.array(item)]);

/** A fault meets every request that has all the named properties. */
const matchSchema = z.strictObject({
  service: z.enum(["api", "web"]).optional(),
  method: z.string().optional(),
  /** The `kind` of a route, for example `repository` or `token`. */
  kind: oneOrMore(z.string()).optional(),
  /** An ID, or `owner/name` as it is now. */
  repository: oneOrMore(z.union([z.int(), z.string()])).optional(),
  query: z.record(z.string(), z.string()).optional(),
});

const effectSchema = z.discriminatedUnion("type", [
  /** Any answer in place of the right one, for example a `502` or a body of the wrong shape. */
  z.strictObject({
    type: z.literal("answer"),
    status: z.int().min(200).max(599),
    body: z.unknown().optional(),
    headers: z.record(z.string(), z.string()).optional(),
  }),
  /** The right answer, later. Real milliseconds, not those of the clock of the fake. */
  z.strictObject({ type: z.literal("delay"), ms: z.int().nonnegative() }),
  /** No answer, so the client runs into its time limit. */
  z.strictObject({ type: z.literal("hang") }),
  /** The connection breaks: a network error. */
  z.strictObject({ type: z.literal("disconnect") }),
]);

export const faultSchema = z.strictObject({
  match: matchSchema,
  effect: effectSchema,
  /** Lets this many matching requests pass first. */
  skip: z.int().nonnegative().default(0),
  /** Ends after this many requests. Without it the fault stays until it is removed. */
  times: z.int().positive().optional(),
});
export type FaultEffect = z.infer<typeof effectSchema>;
type FaultRule = z.infer<typeof faultSchema>;

export interface FaultTarget {
  readonly service: "api" | "web";
  readonly method: string;
  readonly kind: string | null;
  readonly repository: { readonly id: number; readonly fullName: string } | undefined;
  readonly query: Readonly<Record<string, string>>;
}

const includes = <T>(expected: T | readonly T[] | undefined, isIt: (item: T) => boolean) =>
  expected === undefined || [expected].flat().some((item) => isIt(item as T));

const isMet = ({ match }: FaultRule, target: FaultTarget): boolean =>
  includes(match.service, (service) => service === target.service) &&
  includes(match.method, (method) => method.toUpperCase() === target.method) &&
  includes(match.kind, (kind) => kind === target.kind) &&
  includes(match.repository, (repository) =>
    typeof repository === "number"
      ? repository === target.repository?.id
      : repository.toLowerCase() === target.repository?.fullName.toLowerCase(),
  ) &&
  Object.entries(match.query ?? {}).every(([name, value]) => target.query[name] === value);

const isOver = ({ skip, times, seen }: FaultRule & { seen: number }): boolean =>
  times !== undefined && seen >= skip + times;

/** Counts and never draws at random, so a test gets the same faults in every run. */
export class FaultPlan {
  #rules: readonly (FaultRule & { id: number; seen: number })[] = [];
  #lastId = 0;

  add(rule: FaultRule): { id: number } {
    const id = ++this.#lastId;
    this.#rules = [...this.#rules, { ...rule, id, seen: 0 }];
    return { id };
  }

  remove(id: number): void {
    this.#rules = this.#rules.filter((rule) => rule.id !== id);
  }

  clear(): void {
    this.#rules = [];
  }

  /** The effect of the first active rule. Rules behind it neither act nor count this request. */
  next(target: FaultTarget): FaultEffect | undefined {
    const active = this.#rules.find(
      (rule) => isMet(rule, target) && rule.seen >= rule.skip && !isOver(rule),
    );
    const last = active ? this.#rules.indexOf(active) : this.#rules.length;
    this.#rules = this.#rules.map((rule, index) =>
      index <= last && isMet(rule, target) ? { ...rule, seen: rule.seen + 1 } : rule,
    );
    return active?.effect;
  }
}
