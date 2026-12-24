import type { components } from "./api-types.gen";

// Not "server-only": the browser client uses the list of codes.

type Problem = components["schemas"]["Problem"];
export type ProblemCode = Problem["code"];
/** A wrong field or parameter. `code` is a fixed word and never the refused value. */
export type FieldProblem = NonNullable<Problem["errors"]>[number];

/** Status and title of every code of the contract. The UI chooses its own text by the code. */
const PROBLEMS: Readonly<Record<ProblemCode, { status: number; title: string }>> = {
  malformed_json: { status: 400, title: "The body is not valid JSON" },
  unauthenticated: { status: 401, title: "Sign-in is needed" },
  invalid_signature: { status: 401, title: "The signature is not valid" },
  csrf_rejected: { status: 403, title: "The request does not come from this site" },
  not_found: { status: 404, title: "Not found" },
  app_visible: { status: 409, title: "The app is still visible" },
  no_visible_apps: { status: 409, title: "There is no visible app" },
  not_connected: { status: 409, title: "GitHub is not connected" },
  payload_too_large: { status: 413, title: "The body is too large" },
  unsupported_media_type: { status: 415, title: "The body must be application/json" },
  wrong_host: { status: 421, title: "The request is for another host" },
  validation_failed: { status: 422, title: "A field or parameter is not valid" },
  confirmation_mismatch: { status: 422, title: "The confirmation does not match" },
  deletion_id_expired: { status: 422, title: "The deletion ID is too old" },
  rate_limited: { status: 429, title: "Too many requests" },
  internal_error: { status: 500, title: "Unexpected error" },
  rolled_back: { status: 503, title: "Nothing was changed" },
  result_unknown: { status: 503, title: "The result is not known" },
  unavailable: { status: 503, title: "Not available at the moment" },
};

export const isProblemCode = (value: unknown): value is ProblemCode =>
  typeof value === "string" && Object.hasOwn(PROBLEMS, value);

interface CommonDetails extends ErrorOptions {
  /** The rest of the body must not be received. Always so for `payload_too_large`. */
  readonly closesConnection?: boolean;
}

interface Details extends CommonDetails {
  /** Only for `validation_failed`. */
  readonly errors?: readonly FieldProblem[];
  /** Only for `rate_limited`, and required there. */
  readonly retryAfterSeconds?: number;
}

type ProblemArguments =
  | [code: "rate_limited", details: CommonDetails & { readonly retryAfterSeconds: number }]
  | [code: "validation_failed", details?: CommonDetails & Pick<Details, "errors">]
  | [code: Exclude<ProblemCode, "rate_limited" | "validation_failed">, details?: CommonDetails];

/**
 * Throw this in a guard or handler to answer with a problem of the contract. The client gets the code
 * and the listed fields. A `cause` reaches the log only, through the error serialiser.
 */
export class ProblemError extends Error {
  override readonly name = "ProblemError";
  readonly code: ProblemCode;
  readonly status: number;
  readonly errors: Details["errors"];
  readonly retryAfterSeconds: Details["retryAfterSeconds"];
  readonly closesConnection: boolean;

  constructor(...[code, details = {}]: ProblemArguments) {
    super(code, details);
    const { errors, retryAfterSeconds, closesConnection }: Details = details;
    this.code = code;
    this.status = PROBLEMS[code].status;
    this.errors = errors;
    this.retryAfterSeconds = retryAfterSeconds;
    this.closesConnection = closesConnection ?? code === "payload_too_large";
  }
}

/** The answer for a problem, as RFC 9457 problem details. */
export function problemResponse(
  { code, status, errors, retryAfterSeconds, closesConnection }: ProblemError,
  requestId: string,
): Response {
  const problem: Problem = {
    type: `/problems/${code}`,
    title: PROBLEMS[code].title,
    status,
    code,
    requestId,
    ...(errors && { errors: [...errors] }),
  };
  const headers = new Headers({ "Content-Type": "application/problem+json" });
  if (retryAfterSeconds !== undefined) {
    headers.set("Retry-After", String(Math.max(1, Math.ceil(retryAfterSeconds))));
  }
  if (closesConnection) headers.set("Connection", "close");
  return new Response(JSON.stringify(problem), { status, headers });
}
