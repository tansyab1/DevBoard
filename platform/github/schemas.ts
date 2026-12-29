import { z } from "zod";
import type { RateLimitResource } from "@/platform/metrics/labels";

const SECOND = 1_000;
/**
 * A wrong number must not stop the sync for good. No document gives a longest pause. The hourly limit
 * resets within one hour, and a day leaves room for a secondary limit and for a clock that is wrong.
 */
const LONGEST_PAUSE_MS = 24 * 60 * 60 * SECOND;
const FORBIDDEN = 403;
const TOO_MANY_REQUESTS = 429;

/** For an answer without a body, such as that of `DELETE /installation/token`. */
export const noContentSchema = z.literal("");

const limitSchema = z.looseObject({
  limit: z.int().nonnegative(),
  used: z.int().nonnegative(),
  /** In seconds since 1970. */
  reset: z.int().nonnegative(),
});

/** `GET /rate_limit` */
export const rateLimitSchema = z.looseObject({
  resources: z.looseObject({ core: limitSchema, graphql: limitSchema }),
});

/** The names of GraphQL errors, such as `NOT_FOUND`. Everything else could be a text of GitHub. */
const ERROR_TYPE = /^[A-Z][A-Z_]{0,59}$/;

const NO_ERROR = { type: "", message: "" };
const errorSchema = z
  .object({ type: z.string().catch(""), message: z.string().catch("") })
  .catch(NO_ERROR);

/** The errors that an answer lists, in any form. The messages are only searched, never kept. */
function readErrors(body: unknown): readonly z.infer<typeof errorSchema>[] {
  const listed = z.object({ errors: z.unknown() }).safeParse(body).data?.errors;
  if (listed === undefined) return [];
  return [listed].flat().map((error) => errorSchema.parse(error));
}

/** The types of the errors in a GraphQL answer, or `null` if it has none. */
export function graphqlErrorTypes(body: unknown): readonly string[] | null {
  const errors = readErrors(body);
  if (errors.length === 0) return null;
  return errors.map(({ type }) => type).filter((type) => ERROR_TYPE.test(type));
}

/** The numbers of GitHub's hourly limit after an answer. */
export interface LimitNumbers {
  readonly limit: number;
  readonly used: number;
  readonly remaining: number;
  /** The date in milliseconds. */
  readonly resetAt: number;
}

/** GitHub refused a request because of a limit. No request may leave until `retryAt`. */
export interface RateLimitHit {
  readonly kind: "primary" | "secondary";
  /** The date in milliseconds. `null`: GitHub gave no time. */
  readonly retryAt: number | null;
}

const RESOURCE_NAMES: Readonly<Record<RateLimitResource, string>> = {
  rest: "core",
  graphql: "graphql",
};

function readNumber(headers: Headers, name: string): number | null {
  const text = headers.get(name) ?? "";
  return /^\d{1,12}$/.test(text) ? Number(text) : null;
}

const notTooLate = (time: number, now: number): number => Math.min(time, now + LONGEST_PAUSE_MS);

/** `null` if a number is missing, or if they are those of another limit. */
export function readLimitNumbers(
  headers: Headers,
  resource: RateLimitResource,
  now: number,
): LimitNumbers | null {
  if (headers.get("x-ratelimit-resource") !== RESOURCE_NAMES[resource]) return null;
  const limit = readNumber(headers, "x-ratelimit-limit");
  const used = readNumber(headers, "x-ratelimit-used");
  const remaining = readNumber(headers, "x-ratelimit-remaining");
  const reset = readNumber(headers, "x-ratelimit-reset");
  if (limit === null || used === null || remaining === null || reset === null) return null;
  return { limit, used, remaining, resetAt: notTooLate(reset * SECOND, now) };
}

/**
 * Whether an answer is a refusal because of a limit, by GitHub's description:
 * https://docs.github.com/en/rest/using-the-rest-api/rate-limits-for-the-rest-api#exceeding-the-rate-limit
 *
 * GraphQL answers `200` with an error when its primary limit is reached. A `403` can also mean that the
 * App may not do something. Then nothing in the answer speaks of a limit.
 */
export function readRateLimitHit(
  { status, headers }: Pick<Response, "status" | "headers">,
  body: unknown,
  now: number,
): RateLimitHit | null {
  const errors = readErrors(body);
  const { message } = errorSchema.parse(body);
  const texts = [message, ...errors.map((error) => error.message)];
  const isNamed =
    texts.some((text) => /rate limit/i.test(text)) ||
    errors.some(({ type }) => type === "RATE_LIMITED");
  const retryAfter = readNumber(headers, "retry-after");
  const isUsedUp = readNumber(headers, "x-ratelimit-remaining") === 0;
  const isRefused = status === FORBIDDEN || status === TOO_MANY_REQUESTS;
  const isHit = isRefused
    ? status === TOO_MANY_REQUESTS || isNamed || isUsedUp || retryAfter !== null
    : status === 200 && errors.length > 0 && isNamed;
  if (!isHit) return null;

  if (retryAfter !== null)
    return { kind: "secondary", retryAt: notTooLate(now + retryAfter * SECOND, now) };
  if (!isUsedUp) return { kind: "secondary", retryAt: null };
  const reset = readNumber(headers, "x-ratelimit-reset");
  return {
    kind: texts.some((text) => /secondary/i.test(text)) ? "secondary" : "primary",
    retryAt: reset === null ? null : notTooLate(reset * SECOND, now),
  };
}

/** GitHub's name for a request, for its support. Text of another form is not kept. */
export function readRequestId(headers: Headers): string | undefined {
  const id = headers.get("x-github-request-id") ?? "";
  return /^[\dA-Za-z:-]{1,100}$/.test(id) ? id : undefined;
}

/**
 * The parameters that say where a page starts. Nothing else of a link is taken over:
 * https://docs.github.com/en/rest/using-the-rest-api/using-pagination-in-the-rest-api#using-link-headers
 */
const PAGING_KEYS: ReadonlySet<string> = new Set(["page", "before", "after", "since"]);

/**
 * Where the next page starts, from the `link` header, to be added to the parameters of the request.
 * `null` on the last page. `undefined`: there is a next page, but the header does not say where.
 */
export function readNextPage(
  headers: Headers,
): Readonly<Record<string, string>> | null | undefined {
  const address = /<([^<>]*)>; rel="next"/.exec(headers.get("link") ?? "")?.[1];
  if (address === undefined) return null;
  const parameters = [...(URL.parse(address)?.searchParams ?? [])];
  const place = parameters.filter(([name]) => PAGING_KEYS.has(name));
  return place.length === 0 ? undefined : Object.fromEntries(place);
}
