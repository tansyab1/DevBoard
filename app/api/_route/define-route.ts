import "server-only";
import type { z } from "zod";
import { getConfig } from "@/platform/config";
import {
  BODY_LIMIT,
  parseJson,
  readBody,
  readWebhookBody,
  requireJsonType,
} from "@/platform/http/body";
import {
  isForeignSubrequest,
  isPageNavigation,
  type NavigationSource,
} from "@/platform/http/navigation";
import { ProblemError, problemResponse } from "@/platform/http/problem";
import { createNonce, isOwnHost, setSecurityHeaders } from "@/platform/http/security-headers";
import {
  assertExplicitObjects,
  validate,
  validateBody,
  validateQuery,
} from "@/platform/http/validate";
import { logger, requestIdFrom, type Logger } from "@/platform/logging";
import { recordSecurityEvent, type WebhookRefusal } from "@/platform/logging/security-events";
import type { Guard, GuardInput, RouteTemplate } from "./guard";
import { checkCsrf } from "./guards/csrf";
import { checkOwner } from "./guards/owner";
import { checkRateLimit } from "./guards/rate-limit";

/** Every other method counts as a change and needs the CSRF check (ADR-0003). */
const SAFE_METHODS = new Set(["GET", "HEAD", "OPTIONS"]);

type Schema = z.ZodType | undefined;
type Output<S extends Schema> = S extends z.ZodType ? z.output<S> : undefined;

/** Every parameter as it came: names and values are unchecked, may repeat, and must reach no log or address. */
export type UncheckedQuery = readonly (readonly [name: string, value: string])[];

/** What a handler gets. Input without a schema is missing here, so nothing unchecked is used. */
export interface RouteInput<P extends Schema, Q extends Schema, B extends Schema> {
  readonly params: Output<P>;
  readonly query: Output<Q>;
  readonly body: Output<B>;
  readonly headers: Headers;
  readonly requestId: string;
  readonly log: Logger;
}

interface SignatureCheck {
  /** The header with the signature. A request without it is refused before the body is read. */
  readonly signatureHeader: string;
  /** Without a secret the answer is 404, and nothing is read. */
  readonly isConfigured: () => boolean;
  /** Whether the signature fits the raw bytes. Only `true` lets the request in. */
  readonly verifySignature: (input: {
    readonly signature: string;
    readonly rawBody: Uint8Array;
    readonly requestId: string;
  }) => boolean | Promise<boolean>;
}

type Access =
  /** `owner` is the default. `public` routes have a reason in the public list (ADR-0003). */
  | ({ readonly access?: "owner" | "public" } & { readonly [K in keyof SignatureCheck]?: never })
  /**
   * For webhooks: up to 5 MB, no owner and no CSRF check. The signature is checked before parsing.
   * They pass by `proxy.ts`, so the kit checks the `Host` first and sets the security headers.
   * The kit records each refusal as the security event `webhook_refusal`.
   */
  | ({ readonly access: "signature" } & SignatureCheck);

type Handler<Input> = (input: Input) => Response | Promise<Response>;

type QueryAndHandler<P extends Schema, Q extends Schema, B extends Schema> =
  | {
      readonly query?: Q;
      readonly rawQuery?: never;
      /** Returns `success()` or `noContent()`, and throws a `ProblemError` to refuse. */
      readonly handler: Handler<RouteInput<P, Q, B>>;
    }
  /**
   * Only for a route whose contract has no 422, so that it must answer a wrong query itself. The route
   * inventory lists each one.
   */
  | {
      readonly query?: never;
      readonly rawQuery: true;
      readonly handler: Handler<
        RouteInput<P, undefined, B> & { readonly uncheckedQuery: UncheckedQuery }
      >;
    };

interface Common<P extends Schema, B extends Schema> {
  /** The path in the contract, which stands in the log instead of the address. */
  readonly route: RouteTemplate;
  readonly params?: P;
  readonly body?: B;
  /**
   * For routes that a probe calls every few seconds: a 2xx answer is logged at this level, not `info`.
   * Refusals and failures keep their level.
   */
  readonly successLogLevel?: "debug";
  /**
   * For a route that is a page to open, not data to load. Every other request gets the refusal, before it is
   * counted: with images or frames, a page of another site could use up the limit of the owner's browser.
   * So `refusal` must cost nothing: no request, no database. Any client can leave the headers out,
   * and is then counted as usual.
   */
  readonly navigation?: {
    readonly from: NavigationSource;
    readonly refusal: () => Response;
  };
  /**
   * The answer to an unexpected error, if the contract declares another one than a problem. The error is
   * logged as usual. A `ProblemError` still becomes a problem. So does the error if this throws or gives
   * no usable answer or a 2xx.
   */
  readonly failureResponse?: () => Response;
  /**
   * For a page of the owner that a browser opens: without a session the answer is 303 to the sign-in page, not
   * 401. The place is fixed here, so nothing in a request can choose another one.
   */
  readonly redirectsToSignIn?: true;
}

export type RouteDefinition<P extends Schema, Q extends Schema, B extends Schema> = Access &
  Common<P, B> &
  QueryAndHandler<P, Q, B>;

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
>(given: RouteDefinition<P, Q, B>): Route {
  // A copy, so that a later change of the object cannot open a route.
  const definition = { ...given };
  assertAccess(definition);
  if (definition.rawQuery && definition.query) {
    throw new TypeError("A route has either a schema for its query or rawQuery.");
  }
  const { route, access = "owner" } = definition;
  if (definition.redirectsToSignIn && access !== "owner") {
    throw new TypeError("Only a route of the owner redirects to the sign-in page.");
  }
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
    // Behind `proxy.ts`, as without a signature, Next.js keeps the headers that are there already.
    if (access === "signature") {
      setSecurityHeaders(response.headers, getConfig("web").appUrl, createNonce());
    }
    log[levelOf(response, failure, definition.successLogLevel)](
      "request",
      {
        method: request.method,
        route,
        status: response.status,
        durationMs: Math.round(performance.now() - startedAt),
      },
      ...failure,
    );
    return response;
  };
  return Object.assign(handle, { access });
}

interface Outcome {
  readonly response: Response;
  /** What was thrown, if the server is to blame. A tuple, because `undefined` can be thrown too. */
  readonly failure: [] | [error: unknown];
}

function levelOf(
  { ok, status }: Response,
  failure: Outcome["failure"],
  successLogLevel: "debug" | "info" = "info",
): "debug" | "info" | "error" {
  if (failure.length > 0 || status >= 500) return "error";
  return ok ? successLogLevel : "info";
}

/** The types already refuse these mistakes. The check also holds for a cast, and runs at load. */
function assertAccess(definition: Access): void {
  const { access = "owner", signatureHeader, isConfigured, verifySignature } = definition;
  if (!["owner", "public", "signature"].includes(access)) {
    throw new TypeError("The access of a route must be owner, public or signature.");
  }
  const parts = [signatureHeader, isConfigured, verifySignature];
  if (access !== "signature" && parts.some((part) => part !== undefined)) {
    throw new TypeError("Only a route with the access signature checks a signature.");
  }
  if (
    access === "signature" &&
    !(
      signatureHeader &&
      typeof isConfigured === "function" &&
      typeof verifySignature === "function"
    )
  ) {
    throw new TypeError(
      "A route with a signature needs signatureHeader, isConfigured and verifySignature.",
    );
  }
}

async function answer<P extends Schema, Q extends Schema, B extends Schema>(
  definition: RouteDefinition<P, Q, B>,
  context: RouteContext,
  input: GuardInput,
): Promise<Outcome> {
  const { request, requestId, log } = input;
  const { navigation } = definition;
  try {
    if (definition.access === "signature") checkHost(request);
    if (navigation && !isPageNavigation(request.headers, navigation.from)) {
      return { response: withoutCaching(navigation.refusal()), failure: [] };
    }
    await runGuards(definition.access ?? "owner", input);
    const { params, query, rawQuery } = definition;
    const { searchParams } = new URL(request.url);
    const checked = {
      params: params && validate(params, await context.params),
      query: query && validateQuery(query, searchParams),
      body: await checkBody(definition, input),
    } as Pick<RouteInput<P, Q, B>, "params" | "query" | "body">;
    const { headers } = request;
    const unchecked = rawQuery && { uncheckedQuery: readOnly(searchParams) };
    // The two forms of a definition differ only in the input that was made for each above.
    const handler = definition.handler as Handler<RouteInput<P, Q, B>>;
    const response = await handler({ ...checked, headers, requestId, log, ...unchecked });
    return { response: withoutCaching(response), failure: [] };
  } catch (error) {
    const isProblem = error instanceof ProblemError;
    if (definition.redirectsToSignIn && isProblem && error.code === "unauthenticated") {
      return { response: withoutCaching(signInRedirect()), failure: [] };
    }
    const ownResponse = isProblem ? undefined : failureResponseOf(definition);
    if (ownResponse) return { response: ownResponse, failure: [error] };

    const problem = isProblem ? error : new ProblemError("internal_error", { cause: error });
    return {
      response: withoutCaching(problemResponse(problem, requestId)),
      failure: problem.status >= 500 ? [error] : [],
    };
  }
}

const signInRedirect = (): Response =>
  new Response(null, { status: 303, headers: { Location: "/sign-in" } });

/** The check of `proxy.ts`, for the requests that pass by it. The rest of the body is not received. */
function checkHost({ headers }: Request): void {
  if (isOwnHost(headers.get("host"), getConfig("web").appUrl)) return;
  throw new ProblemError("wrong_host", { closesConnection: true });
}

const readOnly = (query: URLSearchParams): UncheckedQuery =>
  Object.freeze([...query].map((parameter) => Object.freeze(parameter)));

/** `undefined` without a usable one. A success is not usable: the error may come from a guard. */
function failureResponseOf({
  failureResponse,
}: Pick<Common<Schema, Schema>, "failureResponse">): Response | undefined {
  if (!failureResponse) return undefined;
  try {
    const response = withoutCaching(failureResponse());
    return response.ok ? undefined : response;
  } catch {
    // The log line of the request holds the error that came first, and status 500 instead of this answer.
    return undefined;
  }
}

/**
 * A page of another site could use up the limit of the owner's browser with images or `fetch`. Such a
 * request never carries the session, so it gets the refusal that it would get anyway, before it is
 * counted: 403 for a change, 401 for a read. Only routes of the API for the owner declare both.
 */
const isRefusedUncounted = (access: Route["access"], { request, route }: GuardInput): boolean =>
  access === "owner" && route.startsWith("/api/v1/") && isForeignSubrequest(request.headers);

async function runGuards(access: Route["access"], input: GuardInput): Promise<void> {
  const isChange = !SAFE_METHODS.has(input.request.method);
  if (isRefusedUncounted(access, input)) {
    if (isChange) await runGuard(checkCsrf, input);
    throw new ProblemError("unauthenticated");
  }
  await runGuard(checkRateLimit, input);
  if (access === "signature") return;
  if (isChange) await runGuard(checkCsrf, input);
  if (access !== "public") await runGuard(checkOwner, input);
}

/** A guard refuses by throwing. One that returns `false` or an answer is wrong and lets nobody in. */
async function runGuard(guard: Guard, input: GuardInput): Promise<void> {
  const result: unknown = await guard(input);
  if (result !== undefined) throw new TypeError("A guard returned a value.");
}

async function checkBody<P extends Schema, Q extends Schema, B extends Schema>(
  definition: RouteDefinition<P, Q, B>,
  input: GuardInput,
): Promise<unknown> {
  const { request } = input;
  if (definition.access === "signature") {
    const rawBody = await readSignedBody(definition, input);
    return definition.body && validateBody(definition.body, parseJson(rawBody));
  }
  if (!definition.body) return undefined;
  requireJsonType(request.headers);
  return validateBody(definition.body, parseJson(await readBody(request, BODY_LIMIT)));
}

/** The bytes of a request whose signature is right. The one place that records its refusals. */
async function readSignedBody(
  { signatureHeader, isConfigured, verifySignature }: SignatureCheck,
  { request, requestId }: GuardInput,
): Promise<Uint8Array> {
  const refuse = (reason: WebhookRefusal, problem: ProblemError): never => {
    recordSecurityEvent({ action: "webhook_refusal", requestId, reason });
    throw problem;
  };
  /** Records a problem with this code, and passes every other error on. */
  const refuseFor = (code: ProblemError["code"], reason: WebhookRefusal) => (error: unknown) => {
    if (error instanceof ProblemError && error.code === code) return refuse(reason, error);
    throw error;
  };

  // Compared with true, because a forgotten await would give a promise.
  if ((isConfigured() as unknown) !== true) throw new ProblemError("not_found");
  const signature = request.headers.get(signatureHeader);
  if (!signature) return refuse("missing_signature", new ProblemError("invalid_signature"));

  const rawBody = await readWebhookBody(request).catch(refuseFor("payload_too_large", "too_large"));
  try {
    const isValid: unknown = await verifySignature({ signature, rawBody, requestId });
    if (isValid !== true) throw new ProblemError("invalid_signature");
  } catch (error) {
    return refuseFor("invalid_signature", "wrong_signature")(error);
  }
  return rawBody;
}

/**
 * ADR-0006: no answer is stored, neither by the browser nor by a proxy. Throws for a value that is no
 * answer, for `Response.error()` and for an answer whose body was already read.
 */
function withoutCaching(response: Response): Response {
  if (!(response instanceof Response)) throw new TypeError("The handler returned no Response.");
  const { body, status, statusText, headers } = response;
  const copy = new Headers(headers);
  copy.set("Cache-Control", "private, no-store");
  return new Response(body, { status, statusText, headers: copy });
}
