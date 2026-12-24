import "server-only";

const SECOND = 1_000;
/** NR-005. One limit for the whole call: connection, redirects, headers and body. */
const GITHUB_TIMEOUT = 15 * SECOND;
const REGISTRY_TIMEOUT = 10 * SECOND;

const KB = 1_024;
/** After decompression. */
export const MAX_RESPONSE_BYTES = 10 * KB * KB;
const FIRST_BUFFER = 16 * KB;

const MAX_REDIRECTS = 5;
const REDIRECT_STATUSES = new Set([301, 302, 303, 307, 308]);
const READ_METHODS = new Set(["GET", "HEAD"]);

/** The URL parser drops or changes these without a word, and no right caller sends them. */
const SUSPICIOUS = /[\\\p{Cc}]/u;

interface Service {
  /** The address in production (ADR-0006). */
  readonly address: string;
  readonly timeout: number;
  /** The only path that may be asked for. */
  readonly onlyPath?: string;
  readonly followsRedirects?: true;
}

const SERVICES = {
  githubApiUrl: {
    address: "https://api.github.com",
    timeout: GITHUB_TIMEOUT,
    followsRedirects: true,
  },
  githubWebUrl: {
    address: "https://github.com",
    timeout: GITHUB_TIMEOUT,
    onlyPath: "/login/oauth/access_token",
  },
  npmRegistryUrl: { address: "https://registry.npmjs.org", timeout: REGISTRY_TIMEOUT },
  pypiUrl: { address: "https://pypi.org", timeout: REGISTRY_TIMEOUT },
} as const satisfies Record<string, Service>;

type ServiceName = keyof typeof SERVICES;

/** The part of `Config` that says where the services are. A missing one may not be called. */
export type OutboundConfig = {
  readonly environment: "production" | "test" | "development";
} & Readonly<Record<"githubApiUrl" | "githubWebUrl", string>> &
  Readonly<Partial<Record<ServiceName, string>>>;

export type OutboundErrorCode =
  | "not_allowed"
  | "invalid_request"
  | "redirect_refused"
  | "too_many_redirects"
  | "timeout"
  | "too_large"
  | "network";

/**
 * Holds a code and a host only. The address, the headers, the body and the original error can hold
 * tokens and names of private repositories. `cause` is a new error with the code of Node.js.
 */
export class OutboundError extends Error {
  override readonly name = "OutboundError";

  constructor(
    readonly code: OutboundErrorCode,
    /** With the port. `undefined` if the address could not be read. */
    readonly host: string | undefined,
    options?: ErrorOptions,
  ) {
    super(`Request to ${host ?? "an unreadable address"} failed: ${code}`, options);
  }
}

/** Every other setting of `fetch`, such as a dispatcher that skips the TLS check, is ignored. */
export type OutboundInit = Pick<RequestInit, "method" | "headers" | "body" | "redirect" | "signal">;

/** Can stand in for `fetch` in every library that passes an address and not a `Request`. */
export type OutboundFetch = (url: string | URL, init?: OutboundInit) => Promise<Response>;

interface AllowedService extends Service {
  readonly origin: string;
}

/**
 * The only way to another server (NR-012). It calls the addresses of the configuration and no other,
 * never repeats a request, and returns when the whole body is here.
 *
 * It fails with `OutboundError`, or with the reason of `init.signal` if the caller cancels.
 */
export function createOutboundFetch(config: OutboundConfig): OutboundFetch {
  const services = allowedServices(config);

  return async (address, init = {}) => {
    const url = parse(address);
    const service = url && services.find((candidate) => permits(candidate, url));
    if (!service) throw new OutboundError("not_allowed", url?.host);

    const { host } = url;
    const controller = new AbortController();
    const timer = setTimeout(
      () => controller.abort(new OutboundError("timeout", host)),
      service.timeout,
    );
    let signal = controller.signal;
    try {
      const request = createRequest(url, init);
      signal = AbortSignal.any([controller.signal, request.signal]);
      return await complete(await send(service, request, signal), host);
    } catch (error) {
      if (signal.aborted) throw signal.reason;
      throw error instanceof OutboundError ? error : networkError(host, error);
    } finally {
      clearTimeout(timer);
      // Closes a connection whose answer is not wanted any more. A finished one stays open.
      controller.abort();
    }
  };
}

function allowedServices(config: OutboundConfig): readonly AllowedService[] {
  return (Object.keys(SERVICES) as ServiceName[]).flatMap((name) => {
    const configured = config[name];
    if (configured === undefined) return [];
    const service: Service = SERVICES[name];
    // `platform/config` refuses this too. A configuration made by hand must not get past it.
    if (config.environment === "production" && configured !== service.address) {
      throw new Error(`${name} must not be replaced in production`);
    }
    return [{ ...service, origin: configured }];
  });
}

function parse(address: string | URL, base?: URL): URL | undefined {
  const text = String(address);
  return SUSPICIOUS.test(text) ? undefined : (URL.parse(text, base) ?? undefined);
}

/**
 * An origin is scheme, host and port, and both sides come from the same parser. Not `url.origin`: for
 * `blob:https://api.github.com/x` that is the origin of the address inside.
 */
const permits = ({ origin, onlyPath }: AllowedService, url: URL): boolean =>
  `${url.protocol}//${url.host}` === origin &&
  url.username === "" &&
  url.password === "" &&
  (onlyPath === undefined || url.pathname === onlyPath);

function createRequest(url: URL, { method, headers, body, redirect, signal }: OutboundInit) {
  try {
    return new Request(url, { method, headers, body, redirect, signal });
  } catch {
    // The message can quote a header, so the error is dropped.
    throw new OutboundError("invalid_request", url.host);
  }
}

/** The first answer that is no redirect to follow. */
async function send(service: AllowedService, first: Request, signal: AbortSignal) {
  const { host } = new URL(first.url);
  let request = first;
  for (let redirects = 0; ; redirects++) {
    const response = await fetch(request, { redirect: "manual", signal });
    const location = response.headers.get("location");
    const isAnswer = !REDIRECT_STATUSES.has(response.status) || location === null;
    if (isAnswer || first.redirect === "manual") return response;

    const target = parse(location, new URL(request.url));
    // Only from and to the GitHub API, so `Authorization` never leaves it. A change is not repeated.
    const mayFollow =
      service.followsRedirects && first.redirect === "follow" && READ_METHODS.has(first.method);
    if (!mayFollow || !target || !permits(service, target)) {
      throw new OutboundError("redirect_refused", host);
    }
    if (redirects === MAX_REDIRECTS) throw new OutboundError("too_many_redirects", host);
    request = new Request(target, { method: first.method, headers: first.headers });
  }
}

/** The same answer with its whole body in memory, so that the time limit covers the body too. */
async function complete(response: Response, host: string): Promise<Response> {
  const { body, status, statusText, headers, url } = response;
  const bytes = body && (await readAll(body, host));
  const answer = new Response(bytes, { status, statusText, headers });
  // The constructor cannot set it, and Octokit reads it.
  return Object.defineProperty(answer, "url", { value: url });
}

/** Copies the parts into one buffer, for the reason that `readBody` in `body.ts` gives. */
async function readAll(body: ReadableStream<Uint8Array>, host: string): Promise<ArrayBuffer> {
  const reader = body.getReader();
  let buffer = new ArrayBuffer(FIRST_BUFFER);
  let size = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) return buffer.transfer(size);
    const newSize = size + value.byteLength;
    if (newSize > MAX_RESPONSE_BYTES) throw new OutboundError("too_large", host);
    if (newSize > buffer.byteLength) {
      buffer = buffer.transfer(Math.min(MAX_RESPONSE_BYTES, Math.max(newSize, 2 * size)));
    }
    new Uint8Array(buffer).set(value, size);
    size = newSize;
  }
}

function networkError(host: string, error: unknown): OutboundError {
  const code = (error as { cause?: { code?: unknown } }).cause?.code;
  if (typeof code !== "string") return new OutboundError("network", host);
  return new OutboundError("network", host, {
    cause: Object.assign(new Error("The connection failed"), { code }),
  });
}
