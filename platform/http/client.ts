import type { paths } from "./api-types.gen";
import { isProblemCode, type FieldProblem, type ProblemCode } from "./problem";

export type { FieldProblem, ProblemCode };

const DEFAULT_TIMEOUT_MS = 15_000;
const UUID = /^[\da-f]{8}(?:-[\da-f]{4}){3}-[\da-f]{12}$/i;
const SECONDS = /^\d{1,9}$/;

type Method = "get" | "put" | "post" | "patch" | "delete";
type ApiPath = Extract<keyof paths, `/api/v1/${string}`>;
/** The paths of the contract that have this method. */
type PathWith<M extends Method> = {
  [P in ApiPath]: paths[P] extends Record<M, { responses: unknown }> ? P : never;
}[ApiPath];

type JsonOf<T> = T extends { content: { "application/json": infer Json } } ? Json : undefined;
type AnswerOf<O> = O extends { responses: infer R }
  ? JsonOf<R[keyof R & (200 | 202 | 204)]>
  : never;

type PathInput<O> = O extends { parameters: { path: infer P } } ? { path: P } : { path?: never };
type QueryInput<O> = O extends { parameters: { query: infer Q } }
  ? { query: Q }
  : O extends { parameters: { query?: infer Q } }
    ? { query?: Q }
    : { query?: never };
type BodyInput<O> = O extends { requestBody: { content: { "application/json": infer B } } }
  ? { body: B }
  : { body?: never };

interface CallOptions {
  /** Stops the call, for example when the screen is left. */
  readonly signal?: AbortSignal;
  readonly timeoutMs?: number;
  /** The request goes on when the page goes away. For the last one of a page. */
  readonly keepalive?: boolean;
}
type InputOf<O> = CallOptions & PathInput<O> & QueryInput<O> & BodyInput<O>;
type Arguments<O> = object extends InputOf<O> ? [input?: InputOf<O>] : [input: InputOf<O>];

/** The server refused the request or failed, and said so. `requestId` is the reference to show. */
export class ApiError extends Error {
  override readonly name = "ApiError";

  constructor(
    readonly code: ProblemCode,
    readonly status: number,
    readonly requestId: string,
    readonly errors: readonly FieldProblem[],
    readonly retryAfterSeconds: number | undefined,
  ) {
    super(code);
  }
}

/** A lost connection, a timeout, or an answer that is not DevBoard's. A change may have happened. */
export class NoAnswerError extends Error {
  override readonly name = "NoAnswerError";
}

/**
 * Calls an operation of the contract from the browser and returns `{ data, meta }`, or nothing for
 * 204. Throws `ApiError`, `NoAnswerError`, or the reason of `signal` if the caller stopped the call.
 */
export async function callApi<M extends Method, P extends PathWith<M>>(
  method: M,
  path: P,
  ...[input]: Arguments<paths[P][M]>
): Promise<AnswerOf<paths[P][M]>> {
  const {
    signal,
    timeoutMs = DEFAULT_TIMEOUT_MS,
    keepalive = false,
    ...parts
  } = (input ?? {}) as CallOptions & Parts;
  const url = addressOf(path, parts);
  const timeout = AbortSignal.timeout(timeoutMs);
  const init: RequestInit = {
    method: method.toUpperCase(),
    cache: "no-store",
    credentials: "same-origin",
    redirect: "error",
    keepalive,
    signal: signal ? AbortSignal.any([signal, timeout]) : timeout,
    ...(parts.body !== undefined && {
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(parts.body),
    }),
  };

  const { answer, text } = await send(url, init, signal);
  return readAnswer(answer, text) as AnswerOf<paths[P][M]>;
}

interface Parts {
  readonly path?: Readonly<Record<string, string | number>>;
  readonly query?: Readonly<Record<string, string | number | boolean | undefined>>;
  readonly body?: unknown;
}

function addressOf(template: string, { path = {}, query = {} }: Parts): string {
  const address = template.replaceAll(/\{(\w+)\}/g, (_, name: string) => {
    const value = String(path[name] ?? "");
    // The browser would resolve these to another path, also when they are encoded.
    if (["", ".", ".."].includes(value)) throw new TypeError(`${name} is not a valid parameter`);
    return encodeURIComponent(value);
  });
  const values = Object.entries(query).flatMap(([name, value]) =>
    value === undefined ? [] : [[name, String(value)]],
  );
  return values.length > 0 ? `${address}?${new URLSearchParams(values).toString()}` : address;
}

async function send(url: string, init: RequestInit, signal: AbortSignal | undefined) {
  try {
    const answer = await fetch(url, init);
    return { answer, text: await answer.text() };
  } catch (cause) {
    if (signal?.aborted) throw cause;
    throw new NoAnswerError("no answer", { cause });
  }
}

function readAnswer(answer: Response, text: string): unknown {
  if (answer.status === 204) return undefined;
  const body = parse(text);
  if (answer.ok) {
    if (isEnvelope(body)) return body;
    throw new NoAnswerError("not an answer of the API");
  }
  if (!isProblem(body) || body.status !== answer.status)
    throw new NoAnswerError("not a problem of the API");
  const wait = answer.headers.get("retry-after") ?? "";
  throw new ApiError(
    body.code,
    answer.status,
    body.requestId,
    body.errors ?? [],
    SECONDS.test(wait) ? Number(wait) : undefined,
  );
}

function parse(text: string): unknown {
  try {
    return JSON.parse(text);
  } catch (cause) {
    throw new NoAnswerError("not JSON", { cause });
  }
}

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null;

const isEnvelope = (body: unknown) =>
  isRecord(body) &&
  "data" in body &&
  isRecord(body.meta) &&
  typeof body.meta.serverTime === "string" &&
  !Number.isNaN(Date.parse(body.meta.serverTime));

const isFieldProblem = (value: unknown): value is FieldProblem =>
  isRecord(value) && typeof value.field === "string" && typeof value.code === "string";

interface ReadProblem {
  code: ProblemCode;
  status: number;
  requestId: string;
  errors?: FieldProblem[];
}

const isProblem = (body: unknown): body is ReadProblem =>
  isRecord(body) &&
  isProblemCode(body.code) &&
  typeof body.status === "number" &&
  typeof body.requestId === "string" &&
  UUID.test(body.requestId) &&
  (body.errors === undefined || (Array.isArray(body.errors) && body.errors.every(isFieldProblem)));
