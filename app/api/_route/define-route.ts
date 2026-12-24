import "server-only";
import type { z } from "zod";
import {
  BODY_LIMIT,
  parseJson,
  readBody,
  requireJsonType,
  WEBHOOK_BODY_LIMIT,
} from "@/platform/http/body";
import { ProblemError, problemResponse } from "@/platform/http/problem";
import {
  assertExplicitObjects,
  validate,
  validateBody,
  validateQuery,
} from "@/platform/http/validate";
import { logger, requestIdFrom, type Logger } from "@/platform/logging";
import type { GuardInput, RouteTemplate } from "./guard";
import { checkCsrf } from "./guards/csrf";
import { checkOwner } from "./guards/owner";
import { checkRateLimit } from "./guards/rate-limit";

/** Every other method counts as a change and needs the CSRF check (ADR-0003). */
const SAFE_METHODS = new Set(["GET", "HEAD", "OPTIONS"]);

type Schema = z.ZodType | undefined;
type Output<S extends Schema> = S extends z.ZodType ? z.output<S> : undefined;

/** What a handler gets. Input without a schema is missing here, so nothing unchecked is used. */
export interface RouteInput<P extends Schema, Q extends Schema, B extends Schema> {
  readonly params: Output<P>;
  readonly query: Output<Q>;
  readonly body: Output<B>;
  readonly headers: Headers;
  readonly requestId: string;
  readonly log: Logger;
}

type Access =
  /** `owner` is the default. `public` routes have a reason in the public list (ADR-0003). */
  | { readonly access?: "owner" | "public"; readonly verifySignature?: never }
  /** For webhooks: up to 5 MB, no owner and no CSRF check. The signature is checked before parsing. */
  | {
      readonly access: "signature";
      /** Throws a `ProblemError` unless the signature fits the raw bytes. */
      readonly verifySignature: (input: {
        readonly rawBody: Uint8Array;
        readonly headers: Headers;
      }) => void | Promise<void>;
    };

export type RouteDefinition<P extends Schema, Q extends Schema, B extends Schema> = Access & {
  /** The path in the contract, which stands in the log instead of the address. */
  readonly route: RouteTemplate;
  readonly params?: P;
  readonly query?: Q;
  readonly body?: B;
  /** Returns `success()` or `noContent()`, and throws a `ProblemError` to refuse. */
  readonly handler: (input: RouteInput<P, Q, B>) => Response | Promise<Response>;
};

interface RouteContext {
  readonly params: Promise<unknown>;
}

export interface Route {
  (request: Request, context: RouteContext): Promise<Response>;
  /** For the route inventory (T-028). */
  readonly access: "owner" | "public" | "signature";
}

/**
 * Makes a route handler: `export const GET = defineRoute({ … })`. It runs the guards, then checks the
 * input, then calls the handler. Every failure becomes a problem of the contract, no answer may be
 * cached, and each request writes one log line.
 */
export function defineRoute<
  P extends Schema = undefined,
  Q extends Schema = undefined,
  B extends Schema = undefined,
>(definition: RouteDefinition<P, Q, B>): Route {
  const { route, access = "owner" } = definition;
  for (const schema of [definition.params, definition.query, definition.body]) {
    if (schema) assertExplicitObjects(schema);
  }

  const handle = async (request: Request, context: RouteContext): Promise<Response> => {
    const startedAt = performance.now();
    const requestId = requestIdFrom(request.headers.get("x-request-id"));
    const log = logger.child({ requestId });

    const { response, failure } = await answer(definition, context, {
      request,
      route,
      requestId,
      log,
    });
    log[response.status >= 500 ? "error" : "info"](
      "request",
      {
        method: request.method,
        route,
        status: response.status,
        durationMs: Math.round(performance.now() - startedAt),
      },
      ...failure,
    );
    return withoutCaching(response);
  };
  return Object.assign(handle, { access });
}

interface Outcome {
  readonly response: Response;
  /** What was thrown, if the server is to blame. A tuple, because `undefined` can be thrown too. */
  readonly failure: [] | [error: unknown];
}

async function answer<P extends Schema, Q extends Schema, B extends Schema>(
  definition: RouteDefinition<P, Q, B>,
  context: RouteContext,
  input: GuardInput,
): Promise<Outcome> {
  const { request, requestId, log } = input;
  try {
    await runGuards(definition.access ?? "owner", input);
    const { params, query } = definition;
    const checked = {
      params: params && validate(params, await context.params),
      query: query && validateQuery(query, new URL(request.url).searchParams),
      body: await checkBody(definition, request),
    } as Pick<RouteInput<P, Q, B>, "params" | "query" | "body">;
    const { headers } = request;
    const response = await definition.handler({ ...checked, headers, requestId, log });
    return { response, failure: [] };
  } catch (error) {
    const problem =
      error instanceof ProblemError ? error : new ProblemError("internal_error", { cause: error });
    return {
      response: problemResponse(problem, requestId),
      failure: problem.status >= 500 ? [error] : [],
    };
  }
}

async function runGuards(access: Route["access"], input: GuardInput): Promise<void> {
  await checkRateLimit(input);
  if (access === "signature") return;
  if (!SAFE_METHODS.has(input.request.method)) await checkCsrf(input);
  if (access === "owner") await checkOwner(input);
}

async function checkBody<P extends Schema, Q extends Schema, B extends Schema>(
  definition: RouteDefinition<P, Q, B>,
  request: Request,
): Promise<unknown> {
  const { headers } = request;
  if (definition.access === "signature") {
    const rawBody = await readBody(request, WEBHOOK_BODY_LIMIT);
    await definition.verifySignature({ rawBody, headers });
    return definition.body && validateBody(definition.body, parseJson(rawBody));
  }
  if (!definition.body) return undefined;
  requireJsonType(headers);
  return validateBody(definition.body, parseJson(await readBody(request, BODY_LIMIT)));
}

/** ADR-0006: no answer is stored, neither by the browser nor by a proxy. */
function withoutCaching({ body, status, statusText, headers }: Response): Response {
  const copy = new Headers(headers);
  copy.set("Cache-Control", "private, no-store");
  return new Response(body, { status, statusText, headers: copy });
}
