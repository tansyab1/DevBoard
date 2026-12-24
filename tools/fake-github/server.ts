/**
 * The fake GitHub: a stand-in for `api.github.com` and `github.com` in tests and development. It
 * holds no real credential and never calls GitHub. Nothing of `app/`, `platform/` or `worker/` may
 * import it (`tools/eslint-rules/boundaries.mjs`), so it is not part of a production build.
 *
 * It listens on three addresses: the API, the web pages for sign-in and installation, and the
 * control interface. The last one has its own port, so no path of GitHub can reach it.
 *
 * - In a test: `const fake = await startFakeGithub()`, then `fake.control.load({ … })`.
 * - From another process: `POST <control>/<command>` with the same argument as JSON.
 *
 * Sources, read on 2026-12-24:
 * - https://docs.github.com/en/rest/using-the-rest-api/troubleshooting-the-rest-api
 * - https://docs.github.com/en/rest/about-the-rest-api/api-versions
 * - https://docs.github.com/en/rest/using-the-rest-api/getting-started-with-the-rest-api#user-agent
 *
 * Simplified: no HEAD requests, no media types besides JSON, no 410 for a retired version.
 */
import { once } from "node:events";
import {
  createServer,
  type IncomingHttpHeaders,
  type IncomingMessage,
  type Server,
  type ServerResponse,
} from "node:http";
import type { AddressInfo } from "node:net";
import { setTimeout as sleep } from "node:timers/promises";
import { fileURLToPath } from "node:url";
import type { JWTPayload } from "jose";
import { z } from "zod";

import {
  appRoutes,
  INSTALLATION_ID,
  loadSchema,
  putRepositorySchema,
  signInSchema,
  updateInstallationSchema,
  updateRepositorySchema,
  World,
  type Repository,
} from "./app";
import {
  appKey,
  Auth,
  authRoutes,
  callerKey,
  refusalOf,
  updateAppSchema,
  type AppRegistration,
  type Caller,
} from "./auth";
import {
  ACCOUNT_LIMIT,
  ANONYMOUS_LIMIT,
  FaultPlan,
  faultSchema,
  installationLimit,
  parseBody,
  problem,
  RateLimits,
  readBody,
  Refusal,
  rateLimitSchema,
  secondaryLimitSchema,
  secondaryLimitsSchema,
  send,
  withValidators,
  type Answer,
  type Resource,
} from "./limits";

const LOOPBACK = "127.0.0.1";
const PORTS = { api: 4010, web: 4011, control: 4012 };
const API_VERSIONS = ["2022-11-28", "2026-03-10"];
const DOCUMENTATION = "https://docs.github.com/rest";
/** Old entries go first, so a server that runs for days does not grow without end. */
const LARGEST_LOG = 100_000;

type Service = "api" | "web";
export interface Origins {
  readonly api: string;
  readonly web: string;
}

export interface Call {
  readonly url: URL;
  readonly params: Readonly<Record<string, string>>;
  readonly query: Readonly<Record<string, string>>;
  readonly headers: IncomingHttpHeaders;
  readonly body: Readonly<Record<string, unknown>>;
  readonly caller: Caller;
  /** The token of the request, for the route that revokes it. */
  readonly token: string;
  readonly origins: Origins;
  /** The repository of a path below `/repos/{owner}/{repo}`, if the caller may see it. */
  readonly repository: Repository | undefined;
}

/** One endpoint. T-021 and T-134 add theirs to `routesOf()`. */
export interface Route {
  readonly service: Service;
  readonly method: string;
  readonly path: string;
  /** The name of the endpoint in faults and in the log. */
  readonly kind: string;
  /** Who may call. Without it everybody may, and the handler decides what they see. */
  readonly callers?: readonly Caller["type"][];
  /** The permission that an installation token needs to read, except for a public repository. */
  readonly permission?: string;
  readonly resource?: Resource;
  readonly isFree?: boolean;
  handle(call: Call): Answer | Promise<Answer>;
}

export interface RequestRecord {
  readonly service: Service;
  readonly method: string;
  readonly path: string;
  /** Empty for web pages, whose parameters are secrets of the sign-in. */
  readonly query: Readonly<Record<string, string>>;
  readonly kind: string | null;
  readonly repository: string | null;
  readonly caller: string;
  readonly isConditional: boolean;
  /** Requests to the same service that were open, with this one. */
  readonly inFlight: number;
  /** Milliseconds on the clock of the fake. */
  readonly at: number;
  /** `null` while the request is open, and for good if it never got an answer. */
  readonly status: number | null;
}

export interface FakeGithubOptions {
  readonly host?: string;
  /** 0, the default, takes a free port. */
  readonly ports?: Partial<Record<Service | "control", number>>;
  /** The address of the web pages as a browser sees it, for example behind a container. */
  readonly webUrl?: string;
  /** Keeps the App key between starts. The file is made if it is missing. */
  readonly appKeyFile?: string;
  readonly app?: Partial<Pick<AppRegistration, "callbackUrls" | "setupUrl">>;
}

/** Fixed, so that `.env` can name them. They open nothing outside this file. */
const APP: AppRegistration = {
  id: 3001,
  slug: "fake-devboard",
  name: "Fake DevBoard",
  clientId: "Iv1.fake-client-id",
  clientSecret: "fake-client-secret",
  callbackUrls: [
    "http://localhost:3000/auth/github/callback",
    "http://127.0.0.1:3000/auth/github/callback",
  ],
  setupUrl: "http://localhost:3000/github/setup",
};

// --- Control -------------------------------------------------------------------------------------

const nothing = z.strictObject({});
const byId = z.strictObject({ id: z.int() });

/** A command checks its argument, in the process and over HTTP alike. */
const command =
  <S extends z.ZodType, R>(schema: S, run: (input: z.output<S>) => R) =>
  (input: z.input<S>): R =>
    run(schema.parse(input));
const simple = <R>(run: () => R) => {
  const checked = command(nothing, run);
  return (input: z.input<typeof nothing> = {}): R => checked(input);
};

class Instance {
  #offset = 0;
  #lastRecord = 0;
  readonly #records = new Map<number, RequestRecord>();
  readonly now = () => Date.now() + this.#offset;
  readonly faults = new FaultPlan();
  readonly limits = new RateLimits(this.now);
  readonly world = new World(this.now);
  readonly auth: Auth;
  areTagsPerToken = false;

  constructor(app: AppRegistration, privateKey: string) {
    this.auth = new Auth(this.now, app, privateKey);
  }

  advance(ms: number): void {
    this.#offset += ms;
  }

  get records(): readonly RequestRecord[] {
    return [...this.#records.values()];
  }

  clearRecords(): void {
    this.#records.clear();
  }

  /** Adds a record and returns the function that completes it. */
  record(entry: RequestRecord): (change: Partial<RequestRecord>) => void {
    const id = ++this.#lastRecord;
    this.#records.set(id, entry);
    this.#records.delete(id - LARGEST_LOG);
    return (change) => {
      const known = this.#records.get(id);
      if (known) this.#records.set(id, { ...known, ...change });
    };
  }

  hourlyLimit(caller: Caller): number {
    if (caller.type === "anonymous") return ANONYMOUS_LIMIT;
    if (caller.type !== "installation") return ACCOUNT_LIMIT;
    const installation = this.world.installation(caller.installationId);
    return installationLimit(installation ? this.world.granted(installation).length : 0);
  }
}

const createControl = (current: () => Instance, reset: () => void) => ({
  /** Data, limits, faults, clock, tokens and log as at the start. The App key stays. */
  reset: simple(reset),
  state: simple(() => current().world.state()),
  /** Replaces accounts, repositories or installations, and returns all of them. */
  load: command(loadSchema, (data) => {
    current().world.load(data);
    return current().world.state();
  }),
  putRepository: command(putRepositorySchema, (data) => current().world.putRepository(data)),
  updateRepository: command(updateRepositorySchema, (data) =>
    current().world.updateRepository(data),
  ),
  removeRepository: command(byId, ({ id }) => current().world.removeRepository(id)),
  /** Grants and revokes repositories, suspends, and changes permissions. */
  updateInstallation: command(updateInstallationSchema, (data) =>
    current().world.updateInstallation(data),
  ),
  /** Uninstalls the App. */
  removeInstallation: command(byId, ({ id }) => current().world.removeInstallation(id)),
  /** Who is signed in at GitHub, and whether that account agrees. */
  signIn: command(signInSchema, (data) => current().world.signIn(data)),
  updateApp: command(updateAppSchema, (data) => current().auth.updateApp(data)),
  /** The primary limit of one installation. */
  setRateLimit: command(
    rateLimitSchema.extend({ installationId: z.int().default(INSTALLATION_ID) }),
    ({ installationId, ...change }) =>
      current().limits.set(`installation:${installationId}`, change),
  ),
  /** Refuses every request to the API for a time. */
  startSecondaryLimit: command(secondaryLimitSchema, (data) => current().limits.block(data)),
  setSecondaryLimits: command(secondaryLimitsSchema, (data) => current().limits.setSecondary(data)),
  /** Whether an ETag stops matching when the token changes. GitHub does not document it. */
  setValidators: command(z.strictObject({ dependOnToken: z.boolean() }), ({ dependOnToken }) => {
    current().areTagsPerToken = dependOnToken;
  }),
  addFault: command(faultSchema, (rule) => current().faults.add(rule)),
  removeFault: command(byId, ({ id }) => current().faults.remove(id)),
  clearFaults: simple(() => current().faults.clear()),
  /** Moves tokens, codes and limits forward in time, without waiting. */
  advanceClock: command(z.strictObject({ ms: z.int().positive() }), ({ ms }) =>
    current().advance(ms),
  ),
  /** Every request since the start, oldest first, without tokens. */
  requests: command(z.strictObject({ kind: z.string().optional() }), ({ kind }) =>
    current().records.filter((record) => kind === undefined || record.kind === kind),
  ),
  clearRequests: simple(() => current().clearRecords()),
});
export type Control = ReturnType<typeof createControl>;

// --- HTTP ----------------------------------------------------------------------------------------

/** The parameters of a path like `/repos/{owner}/{repo}`, or nothing if it is another path. */
function matchPath(template: string, path: string): Record<string, string> | undefined {
  const [expected, actual] = [template.split("/"), path.split("/")];
  if (expected.length !== actual.length) return undefined;
  const params: Record<string, string> = {};
  for (const [index, part] of expected.entries()) {
    const value = actual[index] ?? "";
    const name = /^\{(\w+)\}$/.exec(part)?.[1];
    if (name === undefined ? part !== value : value === "") return undefined;
    if (name !== undefined) params[name] = value;
  }
  return params;
}

const decode = (text: string): string | undefined => {
  try {
    return decodeURIComponent(text);
  } catch {
    return undefined;
  }
};

interface Found {
  readonly route: Route | undefined;
  readonly params: Record<string, string>;
  readonly repository: Repository | undefined;
  /** Where a renamed repository is now. */
  readonly movedTo: string | undefined;
}

/**
 * Finds the endpoint and its repository. GitHub answers an old name with `301` to
 * `/repositories/{id}`, and its `link` headers use that form too, so it works below every path.
 */
function findRoute(
  routes: readonly Route[],
  world: World,
  service: Service,
  method: string,
  rawPath: string,
): Found {
  const path = decode(rawPath) ?? "";
  const [, id, rest = ""] = /^\/repositories\/(\d+)(\/.*)?$/.exec(path) ?? [];
  const byNumber = id === undefined ? undefined : world.repository(Number(id));
  const wanted = byNumber ? `/repos/${world.fullName(byNumber)}${rest}` : path;
  for (const route of routes) {
    if (route.service !== service || route.method !== method) continue;
    const params = matchPath(route.path, wanted);
    if (!params) continue;
    const found = world.findRepository(params.owner ?? "", params.repo ?? "");
    const below = wanted.split("/").slice(4).join("/");
    return {
      route,
      params,
      repository: found?.repository,
      movedTo: found?.isMoved
        ? `/repositories/${found.repository.id}${below && `/${below}`}`
        : undefined,
    };
  }
  return { route: undefined, params: {}, repository: undefined, movedTo: undefined };
}

type Exchange = Pick<Call, "url" | "query" | "headers" | "origins"> & {
  readonly service: Service;
  readonly method: string;
  readonly text: string;
};

/** Everything between a caller that is known and the answer of the endpoint. */
async function runRoute(
  instance: Instance,
  { route, params, repository, movedTo }: Found,
  caller: Caller,
  exchange: Exchange,
): Promise<Answer> {
  const visible = repository && instance.world.canSee(caller, repository) ? repository : undefined;
  if (!route) return problem(404, "Not Found");
  const refusal = refusalOf(route, caller, visible);
  if (refusal) return refusal;
  if (params.repo !== undefined && !visible) return problem(404, "Not Found");
  if (movedTo !== undefined) {
    const { search } = exchange.url;
    const location = `${exchange.origins.api}${movedTo}${search}`;
    return {
      status: 301,
      headers: { location },
      body: { message: "Moved Permanently", url: location, documentation_url: DOCUMENTATION },
    };
  }
  const { url, query, headers, origins, text } = exchange;
  const answer = await route.handle({
    url,
    query,
    headers,
    origins,
    params,
    caller,
    token: headers.authorization?.split(" ").at(-1) ?? "",
    body: parseBody(text, headers["content-type"]),
    repository: visible,
  });
  return route.permission === undefined
    ? answer
    : {
        ...answer,
        headers: {
          "x-accepted-github-permissions": `${route.permission}=read`,
          ...answer.headers,
        },
      };
}

/** The rules of the API around an endpoint: version, credentials, limits, validators. */
async function answerApi(
  instance: Instance,
  found: Found,
  exchange: Exchange,
  delay: () => Promise<void>,
  onCaller: (caller: Caller) => void,
): Promise<Answer> {
  const { headers, method } = exchange;
  const { world, auth, limits } = instance;
  if (!headers["user-agent"]) {
    return problem(403, "Request forbidden by administrative rules: a User-Agent is required");
  }
  const version = headers["x-github-api-version"] ?? API_VERSIONS[0];
  if (!API_VERSIONS.includes(String(version))) {
    return problem(400, `The API version ${String(version)} is not supported`);
  }
  const caller = await auth.authenticate(headers.authorization);
  if ("refusal" in caller) return caller.refusal;
  onCaller(caller);
  if (caller.type === "installation") {
    const installation = world.installation(caller.installationId);
    if (!installation) return problem(401, "Bad credentials");
    if (installation.suspendedAt !== null) {
      return problem(403, "This installation has been suspended");
    }
  }

  const admission = limits.admit({
    caller: callerKey(caller),
    resource: found.route?.resource ?? "core",
    limit: instance.hourlyLimit(caller),
    isRead: method === "GET",
    isFree: found.route?.isFree ?? false,
  });
  if (!admission.isAdmitted) return admission.answer;
  try {
    await delay();
    const salt = instance.areTagsPerToken ? (headers.authorization ?? "") : "";
    const answer = withValidators(
      await runRoute(instance, found, caller, exchange),
      exchange,
      salt,
    );
    // A 304 is free only for a request "made while correctly authorized".
    const isRefunded = answer.status === 304 && caller.type !== "anonymous";
    return { ...answer, headers: { ...answer.headers, ...admission.settle(isRefunded) } };
  } catch (error) {
    const limitHeaders = admission.settle(false);
    if (!(error instanceof Refusal)) throw error;
    const { answer } = error;
    throw new Refusal({ ...answer, headers: { ...answer.headers, ...limitHeaders } });
  }
}

const rateLimitRoute = (instance: Instance): Route => ({
  service: "api",
  method: "GET",
  path: "/rate_limit",
  kind: "rate_limit",
  isFree: true,
  handle({ caller }) {
    const overview = (resource: Resource) =>
      instance.limits.overview(callerKey(caller), resource, instance.hourlyLimit(caller));
    const core = overview("core");
    // The search limits are part of the schema; DevBoard does not search.
    const search = { limit: 30, used: 0, remaining: 30, reset: core.reset };
    return { status: 200, body: { resources: { core, graphql: overview("graphql"), search } } };
  },
});

const routesOf = (instance: Instance): readonly Route[] => [
  ...authRoutes(instance.auth, instance.world.consent),
  ...appRoutes(instance.world, instance.auth),
  rateLimitRoute(instance),
];

/** Waits, but not longer than the client does. */
async function waitFor(ms: number, response: ServerResponse): Promise<void> {
  const gone = new AbortController();
  response.once("close", () => gone.abort());
  try {
    await sleep(ms, undefined, { signal: gone.signal });
  } catch {
    // The client left, so nobody reads the answer.
  }
}

/** One request to GitHub. `null` means that the client never gets an answer. */
async function answerGithub(
  instance: Instance,
  routes: readonly Route[],
  exchange: Exchange,
  response: ServerResponse,
  note: (change: Partial<RequestRecord>) => void,
): Promise<Answer | null> {
  const { service, method, url, query } = exchange;
  const found = findRoute(routes, instance.world, service, method, url.pathname);
  const { route, repository } = found;
  const fullName = repository ? instance.world.fullName(repository) : null;
  const kind = route?.kind ?? null;
  note({ kind, repository: fullName });

  const target = repository && { id: repository.id, fullName: fullName ?? "" };
  const effect = instance.faults.next({ service, method, kind, query, repository: target });
  if (effect?.type === "disconnect") response.destroy();
  if (effect?.type === "disconnect" || effect?.type === "hang") return null;
  if (effect?.type === "answer") {
    const { status, headers = {}, body = { message: "Server Error" } } = effect;
    return { status, headers, body };
  }
  const delay = async () => {
    if (effect) await waitFor(effect.ms, response);
  };
  if (service === "api") {
    return answerApi(instance, found, exchange, delay, (caller) =>
      note({ caller: callerKey(caller) }),
    );
  }
  await delay();
  return runRoute(instance, found, { type: "anonymous" }, exchange);
}

/** `webOrigin` gives the address of the web pages for the host name that the client used. */
function githubHandler(
  current: () => Instance,
  service: Service,
  webOrigin: (hostname: string) => string,
) {
  let open = 0;
  return async (request: IncomingMessage, response: ServerResponse): Promise<void> => {
    open += 1;
    response.once("close", () => (open -= 1));
    const instance = current();
    const { method = "GET", headers } = request;
    const url = new URL(request.url ?? "/", `http://${headers.host ?? LOOPBACK}`);
    const query = Object.fromEntries(url.searchParams);
    const note = instance.record({
      service,
      method,
      path: url.pathname,
      query: service === "api" ? query : {},
      kind: null,
      repository: null,
      caller: "anonymous",
      isConditional: "if-none-match" in headers || "if-modified-since" in headers,
      inFlight: open,
      at: instance.now(),
      status: null,
    });
    const origins = { api: url.origin, web: webOrigin(url.hostname) };
    const answer = await readBody(request)
      .then((text) => {
        const exchange = { service, method, url, query, headers, origins, text };
        return answerGithub(instance, routesOf(instance), exchange, response, note);
      })
      .catch((error: unknown) => {
        if (error instanceof Refusal) return error.answer;
        throw error;
      });
    if (!answer || response.destroyed) return;
    note({ status: answer.status });
    send(response, answer);
  };
}

function controlHandler(control: Control) {
  const commands = new Map<string, (input: never) => unknown>(Object.entries(control));
  return async (request: IncomingMessage, response: ServerResponse): Promise<void> => {
    const { method, url = "/", headers } = request;
    if (method === "GET" && url === "/health") {
      return send(response, { status: 200, body: { status: "ok" } });
    }
    const run = method === "POST" ? commands.get(url.slice(1)) : undefined;
    if (!run) return send(response, { status: 404, body: { error: "Unknown command" } });
    // A page in the developer's browser cannot send this type without a preflight request.
    if (!headers["content-type"]?.startsWith("application/json")) {
      return send(response, { status: 415, body: { error: "Send application/json" } });
    }
    try {
      const input = parseBody(await readBody(request));
      const result = (run as (input: unknown) => unknown)(input);
      send(response, { status: 200, body: result ?? {} });
    } catch (error) {
      if (error instanceof Refusal) return send(response, error.answer);
      const text = error instanceof z.ZodError ? z.prettifyError(error) : String(error);
      send(response, { status: 400, body: { error: text } });
    }
  };
}

type Handler = (request: IncomingMessage, response: ServerResponse) => Promise<void>;

async function listen(host: string, port: number, handler: Handler): Promise<Server> {
  const server = createServer((request, response) => {
    handler(request, response).catch((error: unknown) => {
      // A fault of the fake itself. Its text helps the person who reads the failing test.
      if (response.headersSent) response.destroy();
      else send(response, problem(500, `The fake GitHub failed: ${String(error)}`));
    });
  });
  server.listen(port, host);
  await once(server, "listening");
  return server;
}

const close = async (server: Server): Promise<void> => {
  const closed = once(server, "close");
  server.close();
  server.closeAllConnections();
  await closed;
};

const portOf = (server: Server) => (server.address() as AddressInfo).port;

// --- Start ---------------------------------------------------------------------------------------

export interface FakeGithub {
  /** `api` and `web` are the values of `GITHUB_API_URL` and `GITHUB_WEB_URL`. */
  readonly urls: Readonly<Record<Service | "control", string>>;
  readonly credentials: {
    readonly appId: string;
    readonly slug: string;
    readonly clientId: string;
    readonly clientSecret: string;
    /** Plain PEM. It is never sent over HTTP; another process shares `appKeyFile`. */
    readonly privateKey: string;
  };
  readonly control: Control;
  /** A JWT of the App, right unless claims are changed; `undefined` leaves one out. */
  appJwt(claims?: { [K in "iat" | "exp" | "iss"]?: JWTPayload[K] | undefined }): Promise<string>;
  /** A token of the first installation, with its permissions or with others. */
  installationToken(options?: { permissions?: Readonly<Record<string, string>> }): string;
  close(): Promise<void>;
}

export async function startFakeGithub(options: FakeGithubOptions = {}): Promise<FakeGithub> {
  const { host = LOOPBACK, ports = {}, webUrl, appKeyFile } = options;
  const privateKey = appKey(appKeyFile);
  const app = { ...APP, ...options.app };
  let instance = new Instance(app, privateKey);
  const current = () => instance;
  const control = createControl(current, () => {
    instance = new Instance(app, privateKey);
  });

  const servers: Server[] = [];
  const open = async (port: number | undefined, handler: Handler) => {
    const server = await listen(host, port ?? 0, handler);
    servers.push(server);
    return portOf(server);
  };
  const closeAll = async () => {
    await Promise.all(servers.map(close));
  };
  try {
    // The web port is needed in the answers of the API, so that server is first.
    let webPort = 0;
    const webOrigin = (hostname: string) => webUrl ?? `http://${hostname}:${webPort}`;
    const web = githubHandler(current, "web", webOrigin);
    const api = githubHandler(current, "api", webOrigin);
    const commands = controlHandler(control);
    webPort = await open(ports.web, web);
    const apiPort = await open(ports.api, api);
    const controlPort = await open(ports.control, commands);
    const address = (port: number) => `http://${host}:${port}`;
    return {
      urls: { api: address(apiPort), web: address(webPort), control: address(controlPort) },
      credentials: {
        appId: String(app.id),
        slug: app.slug,
        clientId: app.clientId,
        clientSecret: app.clientSecret,
        privateKey,
      },
      control,
      appJwt: (claims) => instance.auth.signJwt(claims),
      installationToken({ permissions } = {}) {
        const [installation] = instance.world.installations;
        if (!installation) throw new Error("The fake GitHub has no installation");
        return instance.auth.issueInstallationToken({
          type: "installation",
          installationId: installation.id,
          permissions: permissions ?? installation.permissions,
          repositoryIds: null,
        }).token;
      },
      close: closeAll,
    };
  } catch (error) {
    await closeAll();
    throw error;
  }
}

const portSetting = (standard: number) =>
  z.coerce.number().int().min(0).max(65_535).default(standard);
const settingsSchema = z.object({
  DEVBOARD_ENV: z
    .string()
    .refine((value) => value !== "production", "The fake GitHub does not run in production")
    .optional(),
  FAKE_GITHUB_HOST: z.string().min(1).default(LOOPBACK),
  FAKE_GITHUB_API_PORT: portSetting(PORTS.api),
  FAKE_GITHUB_WEB_PORT: portSetting(PORTS.web),
  FAKE_GITHUB_CONTROL_PORT: portSetting(PORTS.control),
  FAKE_GITHUB_WEB_URL: z.url().optional(),
  /** `APP_URL` of the DevBoard that signs in here. */
  FAKE_GITHUB_APP_URL: z.url().optional(),
  FAKE_GITHUB_APP_KEY_FILE: z.string().min(1).optional(),
});

/** The options of a start from the command line, from the environment. */
export function readSettings(environment: Readonly<Record<string, string | undefined>>) {
  const settings = settingsSchema.safeParse(environment);
  if (!settings.success) throw new Error(z.prettifyError(settings.error));
  const { FAKE_GITHUB_WEB_URL, FAKE_GITHUB_APP_URL, FAKE_GITHUB_APP_KEY_FILE, ...rest } =
    settings.data;
  return {
    host: rest.FAKE_GITHUB_HOST,
    ports: {
      api: rest.FAKE_GITHUB_API_PORT,
      web: rest.FAKE_GITHUB_WEB_PORT,
      control: rest.FAKE_GITHUB_CONTROL_PORT,
    },
    ...(FAKE_GITHUB_WEB_URL !== undefined && { webUrl: new URL(FAKE_GITHUB_WEB_URL).origin }),
    ...(FAKE_GITHUB_APP_KEY_FILE !== undefined && { appKeyFile: FAKE_GITHUB_APP_KEY_FILE }),
    ...(FAKE_GITHUB_APP_URL !== undefined && {
      app: {
        callbackUrls: [new URL("/auth/github/callback", FAKE_GITHUB_APP_URL).href],
        setupUrl: new URL("/github/setup", FAKE_GITHUB_APP_URL).href,
      },
    }),
  } satisfies FakeGithubOptions;
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const fake = await startFakeGithub(readSettings(process.env));
  const { api, web, control } = fake.urls;
  process.stdout.write(`Fake GitHub: api ${api}, web ${web}, control ${control}\n`);
  const stop = () => void fake.close();
  process.once("SIGINT", stop);
  process.once("SIGTERM", stop);
}
