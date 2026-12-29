import { z } from "zod";
import type { RateLimitResource } from "@/platform/metrics/labels";

const SECOND = 1_000;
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

/** An answer that lists errors. The messages are only searched, never kept. */
const errorsSchema = z.looseObject({
  message: z.string().catch(""),
  errors: z
    .array(z.looseObject({ type: z.string().catch(""), message: z.string().catch("") }))
    .catch([]),
});
const readErrors = (body: unknown) =>
  errorsSchema.safeParse(body).data ?? { message: "", errors: [] };

/** The types of the errors in a GraphQL answer, or `null` if it has no list of errors. */
export function graphqlErrorTypes(body: unknown): readonly string[] | null {
  const { errors } = readErrors(body);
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

/** `null` if a number is missing, or if they are those of another limit. */
export function readLimitNumbers(
  headers: Headers,
  resource: RateLimitResource,
): LimitNumbers | null {
  if (headers.get("x-ratelimit-resource") !== RESOURCE_NAMES[resource]) return null;
  const limit = readNumber(headers, "x-ratelimit-limit");
  const used = readNumber(headers, "x-ratelimit-used");
  const remaining = readNumber(headers, "x-ratelimit-remaining");
  const reset = readNumber(headers, "x-ratelimit-reset");
  if (limit === null || used === null || remaining === null || reset === null) return null;
  return { limit, used, remaining, resetAt: reset * SECOND };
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
  const { message, errors } = readErrors(body);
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

  if (retryAfter !== null) return { kind: "secondary", retryAt: now + retryAfter * SECOND };
  if (!isUsedUp) return { kind: "secondary", retryAt: null };
  const reset = readNumber(headers, "x-ratelimit-reset");
  return {
    kind: texts.some((text) => /secondary/i.test(text)) ? "secondary" : "primary",
    retryAt: reset === null ? null : reset * SECOND,
  };
}

/** GitHub's name for a request, for its support. Text of another form is not kept. */
export function readRequestId(headers: Headers): string | undefined {
  const id = headers.get("x-github-request-id") ?? "";
  return /^[\dA-Za-z:-]{1,100}$/.test(id) ? id : undefined;
}

/**
 * The query parameters of the next page, from the `link` header. They are to be added to those of the
 * request, because some lists count pages and others name the last item. `null` on the last page.
 */
export function readNextPage(headers: Headers): Readonly<Record<string, string>> | null {
  const address = /<([^<>]+)>; rel="next"/.exec(headers.get("link") ?? "")?.[1] ?? "";
  const url = URL.parse(address);
  return url && Object.fromEntries(url.searchParams);
}
