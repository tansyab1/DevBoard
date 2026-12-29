import { createPrivateKey } from "node:crypto";
import { inspect } from "node:util";
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import { z } from "zod";
import type { Database } from "@/platform/db";
import { createOutboundFetch, OutboundError, type OutboundFetch } from "@/platform/http/outbound";
import { createLogger, type Logger } from "@/platform/logging";
import { INSTALLATION_ID } from "@/tools/fake-github/app";
import { startFakeGithub, type FakeGithub } from "@/tools/fake-github/server";
import { createBreaker } from "./breaker";
import {
  createGateway,
  GatewayError,
  isOutageFailure,
  type Breaker,
  type Budget,
  type GraphqlRequest,
  type Outcome,
  type PauseRecorder,
  type RequestInfo,
  type RestRequest,
  type Suspicion,
} from "./gateway";
import { createProbe } from "./probe";
import { createInstallationTokens, TokenError, type InstallationTokens } from "./tokens";

const NOW = Date.parse("2026-12-29T12:00:00Z");
const DAY = 86_400_000;
/** Stands for a text of GitHub. */
const MARKER = "marker-private-text";
const HIT = { kind: "secondary", retryAt: null } as const;
/** Of the only request that stands for another one, and is never sent itself (R-032 rule 10). */
const TOKEN_ROUTE = "POST /app/installations/{installation_id}/access_tokens";
const stored = () => Promise.resolve();
const PAUSES: PauseRecorder = { started: stored, becamePartial: stored, ended: stored };
const REPOSITORY = { owner: "demo-owner", name: "a-name" };

let fake: FakeGithub;
let tokens: InstallationTokens & { drop: ReturnType<typeof vi.fn<InstallationTokens["drop"]>> };
let outbound: OutboundFetch;
let log: Logger;
let steps: string[];
/** What the budget heard of each attempt. */
let attempts: RequestInfo[];
let outcomes: Outcome[];
let suspicions: Suspicion[];
let settle: (outcome: Outcome) => Promise<void>;
let reserve: (signal: AbortSignal | undefined) => void;
/** `undefined`: a budget that knows nothing of tokens. */
let admitToken: Budget["admitToken"];
let breaker: Breaker;
let sendProbe: Parameters<typeof createProbe>[0]["send"];
let passed: number;

function gateway() {
  const options = {
    config: { githubApiUrl: fake.urls.api },
    fetch: ((url, init) => {
      steps.push("send");
      return outbound(url, init);
    }) satisfies OutboundFetch,
    tokens,
    database: {} as Database,
    clock: {
      now: () => NOW + passed,
      wait: (ms: number) => {
        passed += ms;
        return Promise.resolve();
      },
    },
    random: () => 0,
    log,
    onResume: () => {},
  };
  return createGateway(options, {
    createPauseRecorder: () => PAUSES,
    createProbe: (parts) => {
      sendProbe = parts.send;
      return createProbe(parts);
    },
    createBudget: () => ({
      reserve: (request, signal) => {
        attempts.push(request);
        steps.push("reserve");
        reserve(signal);
        return Promise.resolve({ isGranted: true, settle });
      },
      ...(admitToken && { admitToken }),
    }),
    createBreaker: () => breaker,
  });
}

beforeEach(async () => {
  fake = await startFakeGithub();
  const token = fake.installationToken();
  tokens = {
    get: () => Promise.resolve(token),
    drop: vi.fn<InstallationTokens["drop"]>(() => Promise.resolve([])),
  };
  outbound = createOutboundFetch({
    environment: "test",
    githubApiUrl: fake.urls.api,
    githubWebUrl: fake.urls.web,
  });
  log = createLogger(() => {});
  [steps, attempts, outcomes, suspicions] = [[], [], [], []];
  passed = 0;
  settle = (outcome) => {
    outcomes.push(outcome);
    return Promise.resolve();
  };
  reserve = () => {};
  admitToken = undefined;
  breaker = {
    admit: () => true,
    test: (suspicion) => {
      suspicions.push(suspicion);
      return Promise.resolve("closed");
    },
  };
});
afterEach(() => fake.close());

const read = (change: Partial<Omit<RestRequest, "validator">> = {}) => ({
  route: "GET /repos/{owner}/{repo}" as const,
  repository: REPOSITORY,
  purpose: "scheduled" as const,
  schema: z.unknown(),
  ...change,
});
const query = (schema: GraphqlRequest["schema"] = z.unknown()) => ({
  operation: "Name",
  query: "query Name { viewer { login } }",
  purpose: "scheduled" as const,
  schema,
});
const answerWith = (
  status: number,
  more: { body?: unknown; headers?: Record<string, string> } = {},
) => fake.control.addFault({ match: {}, effect: { type: "answer", status, ...more } });
const failureOf = async (request: Promise<unknown>): Promise<GatewayError> => {
  const error: unknown = await request.then(
    () => undefined,
    (reason: unknown) => reason,
  );
  if (!(error instanceof GatewayError)) throw new Error(`No GatewayError: ${inspect(error)}`);
  return error;
};
/** What the next request looks like on its way. */
function captureNext(): { url: string; init: Parameters<OutboundFetch>[1] }[] {
  const captured: { url: string; init: Parameters<OutboundFetch>[1] }[] = [];
  outbound = (url, init) => {
    captured.push({ url: String(url), init });
    return Promise.resolve(Response.json({}));
  };
  return captured;
}

describe("what may stand in a request", () => {
  test("a link header cannot change the next request", async () => {
    const link = `<${fake.urls.api}/x?page=2&url=%2Finstallation%2Ftoken&method=DELETE>; rel="next"`;
    answerWith(200, { body: {}, headers: { link } });
    const { nextPage } = await gateway().rest(read());
    fake.control.clearRequests();

    await gateway().rest(read({ parameters: { ...nextPage } }));

    expect(fake.control.requests({})).toMatchObject([
      { method: "GET", path: "/repos/demo-owner/a-name", query: { page: "2" } },
    ]);
  });

  test.each([`<https://api.github.com/x?per_page=5>; rel="next"`, `<no address>; rel="next"`])(
    "a next page without a place fails, because the list would look complete (%s)",
    async (link) => {
      answerWith(200, { body: {}, headers: { link } });
      expect(await failureOf(gateway().rest(read()))).toMatchObject({ code: "invalid_response" });
    },
  );

  test.each(["url", "method", "baseUrl", "headers", "request", "mediaType", "data"])(
    "the parameter %s, which steers Octokit, is refused",
    async (name) => {
      const error = await failureOf(gateway().rest(read({ parameters: { [name]: "x" } })));
      expect(error.code).toBe("invalid_request");
      expect(steps).toEqual([]);
    },
  );

  test.each([".", "..", "", undefined, null, ["a"], { a: 1 }])(
    "%o is refused as the value of a placeholder",
    async (sha) => {
      const route = "GET /repos/{owner}/{repo}/git/blobs/{sha}" as const;
      const error = await failureOf(gateway().rest(read({ route, parameters: { sha } })));
      expect(error.code).toBe("invalid_request");
      expect(steps).toEqual([]);
    },
  );

  test.each([".", "..", ""])("%o is refused as the name of a repository", async (name) => {
    const error = await failureOf(gateway().rest(read({ repository: { owner: "a", name } })));
    expect(error.code).toBe("invalid_request");
  });

  test("other values are encoded, and numbers are allowed", async () => {
    const captured = captureNext();
    const route = "GET /repos/{owner}/{repo}/issues/{number}/x/{y}" as const;
    await gateway().rest(read({ route, parameters: { number: 7, y: "../a?b" } }));
    expect(captured[0]?.url).toBe(`${fake.urls.api}/repos/demo-owner/a-name/issues/7/x/..%2Fa%3Fb`);
  });

  test("parameters do not replace the repository", async () => {
    const captured = captureNext();
    await gateway().rest(read({ parameters: { owner: "other", repo: "other" } }));
    await gateway().graphql({
      ...query(),
      repository: REPOSITORY,
      variables: { owner: "other", name: "other" },
    });
    expect(captured[0]?.url).toBe(`${fake.urls.api}/repos/demo-owner/a-name`);
    expect(JSON.parse(captured[1]?.init?.body as string)).toMatchObject({ variables: REPOSITORY });
  });

  test("a request that Octokit cannot build does not count as sent, nor as an outage", async () => {
    const error = await failureOf(gateway().rest(read({ parameters: { q: 1 } })));
    expect(error.code).toBe("invalid_request");
    expect(steps).toEqual(["reserve"]);
    expect(outcomes).toEqual([{ isSent: false }]);
    expect(suspicions).toEqual([]);
  });

  test("the ETag goes alone, also if there is a date", async () => {
    const captured = captureNext();
    const validator = { etag: '"x"', lastModified: new Date(NOW) };
    await gateway().rest({ ...read(), validator });
    const headers = new Headers(captured[0]?.init?.headers);
    expect(headers.get("if-none-match")).toBe('"x"');
    expect(headers.get("if-modified-since")).toBeNull();
  });
});

describe("what the budget hears", () => {
  const HOURLY = {
    "x-ratelimit-resource": "core",
    "x-ratelimit-limit": "60",
    "x-ratelimit-used": "1",
    "x-ratelimit-remaining": "59",
    "x-ratelimit-reset": String(NOW / 1_000 + 3_600),
  };

  test("a question for the limits costs nothing, every other read costs one", async () => {
    await gateway().rest(read({ route: "GET /rate_limit", repository: undefined }));
    answerWith(200, { body: {} });
    await gateway().rest(read());
    expect(attempts.map(({ cost }) => cost)).toEqual([0, 1]);
  });

  test("the numbers of a 401 or of another credential are not those of the installation", async () => {
    answerWith(401, { headers: HOURLY });
    await failureOf(gateway().rest(read()));
    fake.control.clearFaults();
    answerWith(200, { body: {}, headers: HOURLY });
    await gateway().rest(read({ credential: fake.installationToken() }));
    await gateway().rest(read());
    expect(outcomes).toMatchObject([
      { numbers: null },
      { numbers: null },
      { numbers: { limit: 60 } },
    ]);
  });
});

describe("a token request that fails", () => {
  const failWith = (error: Error) => {
    tokens = { ...tokens, get: vi.fn(() => Promise.reject(error)) };
  };

  test.each([
    ["network", new OutboundError("network", "api.github.com"), "network", undefined],
    ["timeout", new OutboundError("timeout", "api.github.com"), "timeout", undefined],
    ["503", new TokenError("refused", 503), "server_error", 503],
  ] as const)("%s starts a test, and is no failure of the app", async (_n, error, code, status) => {
    failWith(error);

    const failure = await failureOf(gateway().rest(read()));

    expect(failure).toMatchObject({ code, status, isAppFailure: false });
    expect(isOutageFailure(failure)).toBe(true);
    expect(tokens.get).toHaveBeenCalledTimes(1);
    expect(steps).toEqual([]);
    // Without a repository, so the breaker repeats it: that asks for the token once more.
    expect(suspicions).toMatchObject([{ failedAt: NOW, request: { route: TOKEN_ROUTE } }]);
    expect(suspicions[0]?.request.repository).toBeUndefined();
  });

  test("no answer to the test opens the breaker", async () => {
    breaker = { ...breaker, test: () => Promise.resolve("open") };
    failWith(new TokenError("refused", 502));
    expect(await failureOf(gateway().rest(read()))).toMatchObject({ code: "github_unavailable" });
  });

  test("a background read and a test request start no test", async () => {
    failWith(new TokenError("refused", 502));
    await failureOf(gateway().rest(read({ purpose: "enrich" })));
    await failureOf(gateway().rest(read({ purpose: "probe" })));
    expect(suspicions).toEqual([]);
  });

  test("a 429 is a rate limit, and starts no test", async () => {
    failWith(new TokenError("refused", 429, HIT));
    const failure = await failureOf(gateway().rest(read()));
    expect(failure).toMatchObject({ code: "rate_limited", status: 429, isAppFailure: false });
    expect(suspicions).toEqual([]);
  });

  test("the budget hears of a 429, and of no other failure", async () => {
    const hitLimit = vi.fn(() => Promise.resolve());
    admitToken = () => Promise.resolve({ isGranted: true, hitLimit });
    failWith(new TokenError("refused", 403));
    await failureOf(gateway().rest(read())).catch(() => {});
    failWith(new TokenError("refused", 503));
    await failureOf(gateway().rest(read()));
    expect(hitLimit).not.toHaveBeenCalled();
    failWith(new TokenError("refused", 429, HIT));
    await failureOf(gateway().rest(read()));
    expect(hitLimit.mock.calls).toEqual([[HIT]]);
  });

  test("none leaves during a pause, for a test request neither", async () => {
    const expectedAt = new Date(NOW + 120_000);
    admitToken = () => Promise.resolve({ isGranted: false, reason: "rate_limit", expectedAt });
    const get = vi.fn(tokens.get);
    tokens = { ...tokens, get };
    for (const purpose of ["scheduled", "probe"] as const) {
      const failure = await failureOf(gateway().rest(read({ purpose })));
      expect(failure).toMatchObject({ code: "rate_limited", expectedAt, isAppFailure: false });
    }
    expect(get).not.toHaveBeenCalled();
    expect(steps).toEqual([]);
    // A request with a credential of its own asks for no token.
    answerWith(200, { body: {} });
    await gateway().rest(read({ credential: fake.installationToken() }));
    expect(steps).toEqual(["reserve", "send"]);
  });

  test("an answer that the outbound module refuses is no outage", async () => {
    failWith(new OutboundError("too_large", "api.github.com"));
    const failure = await failureOf(gateway().rest(read()));
    expect(failure).toMatchObject({ code: "invalid_response", isAppFailure: false });
    expect(suspicions).toEqual([]);
  });

  test.each([
    new TokenError("not_connected"),
    new TokenError("excess_permissions"),
    new TokenError("wrong_permissions"),
    new TokenError("invalid_answer"),
    new TokenError("connection_changed"),
    new TokenError("refused", 401),
    new TokenError("refused", 403),
    new TokenError("refused", 404),
    new GatewayError("server_error", { status: 502 }),
    new Error("the database"),
  ])("%s arrives as it is", async (error) => {
    failWith(error);
    await expect(gateway().rest(read())).rejects.toBe(error);
    expect(suspicions).toEqual([]);
  });

  test("on a retry, the time of the first failure counts", async () => {
    const get = vi.fn(tokens.get).mockRejectedValue(new TokenError("refused", 503));
    get.mockImplementationOnce(tokens.get);
    tokens = { ...tokens, get };
    answerWith(502);

    const failure = await failureOf(gateway().rest(read()));

    expect(failure).toMatchObject({ status: 503, isAppFailure: false });
    expect(get).toHaveBeenCalledTimes(2);
    expect(attempts).toHaveLength(1);
    expect(passed).toBeGreaterThan(0);
    expect(suspicions).toMatchObject([{ failedAt: NOW, request: { route: TOKEN_ROUTE } }]);
  });

  test("only a failure of the request itself counts for the app", () => {
    const codes = [
      "network",
      "refused",
      "no_budget",
      "rate_limited",
      "github_unavailable",
    ] as const;
    expect(codes.filter((code) => new GatewayError(code).isAppFailure)).toEqual([
      "network",
      "refused",
    ]);
  });
});

describe("whether a failure counts for the app", () => {
  const appRequest = read({ mayRetry: false });
  const failWith = (kind: "network" | number) => {
    if (typeof kind === "number") return void answerWith(kind);
    outbound = () => Promise.reject(new OutboundError("network", "api.github.com"));
  };

  test.each(["scheduled", "webhook", "manual", "import", "reconcile"] as const)(
    "it does for a request of the kind %s with a repository",
    async (purpose) => {
      answerWith(404);
      const error = await failureOf(gateway().rest({ ...appRequest, purpose }));
      expect(error).toMatchObject({ code: "not_found", isAppFailure: true });
    },
  );

  test.each([
    ["network", "network"],
    [401, "token_refused"],
    [403, "forbidden"],
    [404, "not_found"],
    [422, "refused"],
    [500, "server_error"],
  ] as const)("it does not without a repository (%s, R-032 rule 10)", async (kind, code) => {
    failWith(kind);
    const request = { ...appRequest, route: "GET /installation/repositories" as const };
    const error = await failureOf(gateway().rest({ ...request, repository: undefined }));
    expect(error).toMatchObject({ code, isAppFailure: false });
    if (typeof kind === "number") expect(error.status).toBe(kind);
    else expect(error.cause).toBeInstanceOf(OutboundError);
  });

  test.each(["scheduled", "manual"] as const)(
    "it does not if GitHub refuses the token of the installation (%s)",
    async (purpose) => {
      const refused = { code: "token_refused", status: 401, isAppFailure: false };
      const one = gateway();
      answerWith(401);
      expect(await failureOf(one.rest({ ...appRequest, purpose }))).toMatchObject(refused);
      expect(await failureOf(one.graphql({ ...query(), purpose }))).toMatchObject(refused);
      // It is no outage either, so the breaker hears nothing.
      expect(suspicions).toEqual([]);
    },
  );

  test("a 401 to a credential of the request keeps its meaning", async () => {
    answerWith(401);
    const error = await failureOf(gateway().rest({ ...appRequest, credential: "ghs_of_somebody" }));
    expect(error).toMatchObject({ code: "unauthorized", status: 401, isAppFailure: true });
    expect(tokens.drop).not.toHaveBeenCalled();
  });

  test("it does not without a repository, also if the request or a query is wrong", async () => {
    const parameters = { url: "x" };
    const wrong = { ...appRequest, route: "GET /rate_limit" as const, parameters };
    const error = await failureOf(gateway().rest({ ...wrong, repository: undefined }));
    expect(error).toMatchObject({ code: "invalid_request", isAppFailure: false });

    answerWith(200, { body: { errors: [{ type: "NOT_FOUND" }] } });
    expect(await failureOf(gateway().graphql(query()))).toMatchObject({
      code: "graphql_errors",
      errorTypes: ["NOT_FOUND"],
      isAppFailure: false,
    });
  });

  test.each(["enrich", "star_history", "probe", "revoke"] as const)(
    "it does not for %s, which is no sync request (rule 11)",
    async (purpose) => {
      answerWith(404);
      const one = gateway();
      const errors = [
        await failureOf(one.rest({ ...appRequest, purpose })),
        await failureOf(one.graphql({ ...query(), purpose, repository: REPOSITORY })),
      ];
      expect(errors.map(({ code }) => code)).toEqual(["not_found", "not_found"]);
      expect(errors.map(({ isAppFailure }) => isAppFailure)).toEqual([false, false]);
    },
  );
});

describe("a request on behalf of a test", () => {
  test.each([
    ["REST", () => read({ mayRetry: true })],
    ["GraphQL", () => ({ ...query(), mayRetry: true, repository: REPOSITORY })],
  ] as const)("%s leaves once, as `probe`, whatever the probe says", async (_name, request) => {
    answerWith(502);
    gateway();

    const failure = await failureOf(sendProbe(request()));

    expect(failure).toMatchObject({ code: "server_error", status: 502, isAppFailure: false });
    expect(attempts).toMatchObject([{ purpose: "probe", repository: REPOSITORY }]);
    expect(suspicions).toEqual([]);
  });
});

describe("GraphQL answers", () => {
  test.each([
    [["boom"], []],
    [[null], []],
    ["boom", []],
    [null, []],
    [{ type: "X" }, ["X"]],
    [["boom", { type: "NOT_FOUND" }], ["NOT_FOUND"]],
  ])("errors of any form fail (%o)", async (errors, errorTypes) => {
    answerWith(200, { body: { data: {}, errors } });
    const error = await failureOf(gateway().graphql(query()));
    expect(error).toMatchObject({ code: "graphql_errors", errorTypes });
  });

  test("an empty list of errors is none", async () => {
    answerWith(200, { body: { data: { a: 1 }, errors: [] } });
    await expect(gateway().graphql(query())).resolves.toEqual({ a: 1 });
  });

  test("the type RATE_LIMITED is enough for a limit", async () => {
    answerWith(200, { body: { errors: [{ type: "RATE_LIMITED", message: "Slow down" }] } });
    const error = await failureOf(gateway().graphql(query()));
    expect(error.code).toBe("rate_limited");
    expect(outcomes).toMatchObject([{ hit: { kind: "secondary", retryAt: null } }]);
  });
});

describe("the reservation", () => {
  test("it is settled once if the breaker or the log throws", async () => {
    const reason = new Error("broken part");
    const admits = breaker;
    const admit = vi.fn(() => true).mockReturnValueOnce(true);
    admit.mockImplementation(() => {
      throw reason;
    });
    breaker = { ...breaker, admit };
    await expect(gateway().rest(read())).rejects.toBe(reason);
    expect(outcomes).toEqual([{ isSent: false }]);

    breaker = admits;
    log = {
      ...log,
      info: () => {
        throw reason;
      },
    };
    answerWith(200, { body: {} });
    await expect(gateway().rest(read())).rejects.toBe(reason);
    expect(outcomes).toHaveLength(2);
    expect(outcomes[1]).toMatchObject({ isSent: true, status: 200 });
  });

  test("it is given back if the breaker opened while the budget waited", async () => {
    const admit = vi.fn(() => false).mockReturnValueOnce(true);
    breaker = { ...breaker, admit };
    expect((await failureOf(gateway().rest(read()))).code).toBe("github_unavailable");
    expect(steps).toEqual(["reserve"]);
    expect(outcomes).toEqual([{ isSent: false }]);
  });

  test("the answer waits until it is settled", async () => {
    let finish = () => {};
    settle = () => new Promise((resolve) => (finish = resolve));
    captureNext();
    let isDone = false;
    const settled = vi.fn(settle);
    settle = settled;
    const request = gateway()
      .rest(read())
      .then(() => (isDone = true));
    await vi.waitFor(() => expect(settled).toHaveBeenCalled());
    await new Promise(setImmediate);
    expect(isDone).toBe(false);
    finish();
    await request;
    expect(isDone).toBe(true);
  });

  test("a caller that has stopped already reserves nothing", async () => {
    const reason = new Error("stopped");
    await expect(gateway().rest(read({ signal: AbortSignal.abort(reason) }))).rejects.toBe(reason);
    expect(steps).toEqual([]);
  });

  test("a caller that stops while it waits for room is not charged", async () => {
    const reason = new Error("stopped");
    const controller = new AbortController();
    reserve = (signal) => {
      expect(signal).toBe(controller.signal);
      controller.abort(reason);
    };
    const request = gateway().rest(read({ signal: controller.signal }));
    await expect(request).rejects.toBe(reason);
    expect(steps).toEqual(["reserve"]);
    expect(outcomes).toEqual([{ isSent: false }]);
  });
});

describe("what GitHub says", () => {
  const usedUp = { "x-ratelimit-remaining": "0", "x-ratelimit-reset": String(NOW / 1_000 + 60) };

  test("retry-after goes before the reset", async () => {
    answerWith(403, { headers: { ...usedUp, "retry-after": "5" } });
    const error = await failureOf(gateway().rest(read()));
    expect(error.expectedAt).toEqual(new Date(NOW + 5_000));
    expect(outcomes).toMatchObject([{ hit: { kind: "secondary", retryAt: NOW + 5_000 } }]);
  });

  test.each<Record<string, string>>([
    { "retry-after": "999999999999" },
    { "x-ratelimit-reset": "999999999999" },
  ])("a pause is never longer than a day (%o)", async (headers) => {
    answerWith(403, { headers: { ...usedUp, ...headers } });
    const error = await failureOf(gateway().rest(read()));
    expect(error.expectedAt).toEqual(new Date(NOW + DAY));
  });

  test("a 503 with retry-after is an outage and no limit, so it is retried as usual", async () => {
    answerWith(503, { headers: { "retry-after": "600" } });
    const error = await failureOf(gateway().rest(read()));
    expect(error.code).toBe("server_error");
    expect(outcomes).toHaveLength(3);
    expect(outcomes[0]).toMatchObject({ status: 503, hit: null });
  });

  test.each([
    [404, "not_found"],
    [500, "server_error"],
  ] as const)("a %i fails, also if the schema takes its body", async (status, code) => {
    answerWith(status, { body: {} });
    expect(await failureOf(gateway().rest(read({ mayRetry: false })))).toMatchObject({ code });
  });

  test("a schema that throws gives a code, without the text", async () => {
    answerWith(200, { body: { data: MARKER } });
    const schema = z.unknown().transform((value) => {
      throw new Error(JSON.stringify(value));
    });
    for (const request of [gateway().rest(read({ schema })), gateway().graphql(query(schema))]) {
      const error = await failureOf(request);
      expect(error).toMatchObject({ code: "invalid_response", status: 200 });
      expect(inspect(error)).not.toContain(MARKER);
    }
  });

  test("two refused tokens in turn are dropped once each", async () => {
    let next = 0;
    tokens = { ...tokens, get: () => Promise.resolve(`ghs_unknown_${String(next++ % 2)}`) };
    const one = gateway();
    for (let request = 0; request < 6; request++) await failureOf(one.rest(read()));
    expect(tokens.drop).toHaveBeenCalledTimes(2);
  });
});

describe("a pause while the token expires, with the real breaker and the real tokens", () => {
  const PAUSE_MS = 30_000;
  const APP = {
    ...REPOSITORY,
    appId: "0f8fad5b-d9cb-469f-a165-70867728950e",
    visibility: "visible" as const,
    lastSyncedAt: new Date(NOW),
    consecutiveFailures: 0,
  };
  const database = {
    select: () => ({
      from: () => Promise.resolve([{ id: INSTALLATION_ID, status: "connected" }]),
    }),
  } as unknown as Database;
  let onResume: ReturnType<typeof vi.fn<() => void>>;
  /** Everything that waits, until its time has come or its signal has ended it. */
  let waits: readonly { readonly due: number; readonly resolve: () => void }[];

  const now = () => Date.now() + passed;
  const wait = (ms: number, signal?: AbortSignal) =>
    new Promise<void>((resolve, reject) => {
      const entry = { due: now() + ms, resolve };
      waits = [...waits, entry];
      signal?.addEventListener("abort", () => {
        waits = waits.filter((other) => other !== entry);
        reject(signal.reason as Error);
      });
    });
  /** A test that runs has its deadline later than this. */
  const isNextTestPlanned = () => waits.some(({ due }) => due <= now() + PAUSE_MS);
  /** Wakes nothing. Like a timer, `wakeUp` can come late. */
  const pass = (ms: number) => {
    passed += ms;
    fake.control.advanceClock({ ms });
  };
  const wakeUp = () => {
    const isDue = ({ due }: { due: number }) => due <= now();
    const ready = waits.filter(isDue);
    waits = waits.filter((entry) => !isDue(entry));
    for (const { resolve } of ready) resolve();
  };
  const tokenRequests = () => fake.control.requests({ kind: "token" }).length;

  function connected() {
    const clock = { now, wait };
    const options = { database, clock, random: () => 0, log, onResume, fetch: outbound };
    return createGateway(
      {
        ...options,
        config: { githubApiUrl: fake.urls.api },
        tokens: createInstallationTokens({
          ...options,
          config: { githubAppId: Number(fake.credentials.appId), githubApiUrl: fake.urls.api },
          appKey: createPrivateKey(fake.credentials.privateKey),
          now,
        }),
      },
      {
        createPauseRecorder: () => PAUSES,
        createBudget: () => ({
          reserve: () => Promise.resolve({ isGranted: true, settle: () => Promise.resolve() }),
        }),
        createBreaker: (parts) => {
          const real = createBreaker(parts);
          return {
            ...real,
            test: (suspicion) => {
              suspicions.push(suspicion);
              return real.test(suspicion);
            },
          };
        },
        createProbe: (parts) => ({
          ...createProbe(parts),
          apps: () => Promise.resolve([APP, { ...APP, appId: "another", name: "other" }]),
        }),
      },
    );
  }

  async function runTest() {
    const requests = fake.control.requests({}).length;
    pass(PAUSE_MS);
    wakeUp();
    await vi.waitFor(() => {
      expect(fake.control.requests({}).length).toBeGreaterThan(requests);
      if (onResume.mock.calls.length === 0) expect(isNextTestPlanned()).toBe(true);
    });
  }

  beforeEach(() => {
    waits = [];
    onResume = vi.fn<() => void>();
  });

  test("a pause ends although the token expired during it", async () => {
    const one = connected();
    // Without retries, nothing waits but the breaker.
    const request = read({ repository: APP, mayRetry: false });
    await one.rest(read({ route: "GET /rate_limit" }));
    expect(tokenRequests()).toBe(1);
    answerWith(502);
    expect((await failureOf(one.rest(request))).code).toBe("github_unavailable");
    await vi.waitFor(() => expect(isNextTestPlanned()).toBe(true));
    pass(2 * 60 * 60_000);

    // A sync asks for no token during the pause.
    expect((await failureOf(one.rest(request))).code).toBe("github_unavailable");
    expect(tokenRequests()).toBe(1);

    // The token requests of a test fail too. They leave, and start no other test.
    await runTest();
    const failed = tokenRequests();
    expect(failed).toBeGreaterThan(1);
    expect(onResume).not.toHaveBeenCalled();
    expect(suspicions).toHaveLength(1);

    fake.control.clearFaults();
    await runTest();
    await vi.waitFor(() => expect(onResume).toHaveBeenCalledTimes(1));
    expect(tokenRequests()).toBe(failed + 1);
    expect(suspicions).toHaveLength(1);
    await expect(one.rest(read({ route: "GET /rate_limit" }))).resolves.toMatchObject({
      isChanged: true,
    });
  });

  test("an outage of the token request alone opens the breaker, and its end closes it", async () => {
    const one = connected();
    fake.control.addFault({ match: { kind: "token" }, effect: { type: "answer", status: 503 } });

    const error = await failureOf(one.rest(read({ route: "GET /rate_limit" })));

    expect(error).toMatchObject({ code: "github_unavailable", isAppFailure: false });
    // The request, and the same once more as the test (R-032 rule 10).
    expect(tokenRequests()).toBeGreaterThanOrEqual(2);
    await vi.waitFor(() => expect(isNextTestPlanned()).toBe(true));
    fake.control.clearFaults();
    await runTest();
    await vi.waitFor(() => expect(onResume).toHaveBeenCalledTimes(1));
    expect(
      fake.control
        .requests({})
        .map(({ path }) => path)
        .join(),
    ).not.toContain("unknown");
    await expect(one.rest(read({ route: "GET /rate_limit" }))).resolves.toBeDefined();
  });
});
