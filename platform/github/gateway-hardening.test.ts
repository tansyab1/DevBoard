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
import { createBudget } from "./budget";
import {
  createGateway,
  GatewayError,
  isOutageFailure,
  type Breaker,
  type GithubRequest,
  type GraphqlRequest,
  type Outcome,
  type RestRequest,
  type Suspicion,
} from "./gateway";
import { createPauseRecorder, createProbe } from "./probe";
import { createInstallationTokens, TokenError, type InstallationTokens } from "./tokens";

const NOW = Date.parse("2026-12-29T12:00:00Z");
const DAY = 86_400_000;
/** Stands for a text of GitHub. */
const MARKER = "marker-private-text";
const REPOSITORY = { owner: "demo-owner", name: "a-name" };

let fake: FakeGithub;
let tokens: InstallationTokens & { drop: ReturnType<typeof vi.fn<InstallationTokens["drop"]>> };
let outbound: OutboundFetch;
let log: Logger;
let steps: string[];
let outcomes: Outcome[];
let suspicions: Suspicion[];
let settle: (outcome: Outcome) => Promise<void>;
let reserve: (signal: AbortSignal | undefined) => void;
let breaker: Breaker;

function gateway() {
  const options = {
    config: { githubApiUrl: fake.urls.api },
    fetch: ((url, init) => {
      steps.push("send");
      return outbound(url, init);
    }) satisfies OutboundFetch,
    tokens,
    database: {} as Database,
    clock: { now: () => NOW, wait: () => Promise.resolve() },
    random: () => 0,
    log,
    onResume: () => {},
  };
  return createGateway(options, {
    createPauseRecorder,
    createProbe,
    createBudget: () => ({
      reserve: (_request, signal) => {
        steps.push("reserve");
        reserve(signal);
        return Promise.resolve({ isGranted: true, settle });
      },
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
  [steps, outcomes, suspicions] = [[], [], []];
  settle = (outcome) => {
    outcomes.push(outcome);
    return Promise.resolve();
  };
  reserve = () => {};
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
    expect(suspicions).toMatchObject([{ failedAt: NOW, request: { route: "GET /rate_limit" } }]);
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
    failWith(new TokenError("refused", 429));
    const failure = await failureOf(gateway().rest(read()));
    expect(failure).toMatchObject({ code: "rate_limited", status: 429, isAppFailure: false });
    expect(suspicions).toEqual([]);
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
  let passed: number;
  let onResume: ReturnType<typeof vi.fn<() => void>>;
  /** Ends the wait for the next test of an open breaker. */
  let nextTest: (() => void) | undefined;

  const pass = (ms: number) => {
    passed += ms;
    fake.control.advanceClock({ ms });
  };
  const tokenRequests = () => fake.control.requests({ kind: "token" }).length;

  function connected() {
    const clock = {
      now: () => Date.now() + passed,
      wait: (ms: number) =>
        ms < PAUSE_MS / 2
          ? Promise.resolve()
          : new Promise<void>((resolve) => (nextTest = resolve)),
    };
    const options = { database, clock, random: () => 0, log, onResume, fetch: outbound };
    return createGateway(
      {
        ...options,
        config: { githubApiUrl: fake.urls.api },
        tokens: createInstallationTokens({
          ...options,
          config: { githubAppId: Number(fake.credentials.appId), githubApiUrl: fake.urls.api },
          appKey: createPrivateKey(fake.credentials.privateKey),
          now: clock.now,
        }),
      },
      {
        createPauseRecorder,
        createBudget,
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
        // What T-153 has to build: one attempt, as a request of the kind `probe`.
        createProbe: ({ send }) => {
          const ask = (request: GithubRequest) =>
            send({ ...request, purpose: "probe", mayRetry: false }).then(
              () => true,
              (error: unknown) => !isOutageFailure(error),
            );
          return {
            apps: () => Promise.resolve([APP, { ...APP, appId: "another", name: "other" }]),
            ask: (request, repository = request.repository) =>
              ask({ ...request, ...(repository && { repository }) }),
            askRateLimit: () => ask(read({ route: "GET /rate_limit" })),
          };
        },
      },
    );
  }

  async function runTest() {
    const requests = fake.control.requests({}).length;
    const run = nextTest;
    nextTest = undefined;
    pass(PAUSE_MS);
    run?.();
    await vi.waitFor(() => {
      expect(fake.control.requests({}).length).toBeGreaterThan(requests);
      if (onResume.mock.calls.length === 0) expect(nextTest).toBeDefined();
    });
  }

  beforeEach(() => {
    passed = 0;
    nextTest = undefined;
    onResume = vi.fn<() => void>();
  });

  test("a pause ends although the token expired during it", async () => {
    const one = connected();
    const request = read({ repository: APP });
    await one.rest(read({ route: "GET /rate_limit" }));
    expect(tokenRequests()).toBe(1);
    answerWith(502);
    expect((await failureOf(one.rest(request))).code).toBe("github_unavailable");
    await vi.waitFor(() => expect(nextTest).toBeDefined());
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
    await vi.waitFor(() => expect(nextTest).toBeDefined());
    fake.control.clearFaults();
    await runTest();
    await vi.waitFor(() => expect(onResume).toHaveBeenCalledTimes(1));
    await expect(one.rest(read({ route: "GET /rate_limit" }))).resolves.toBeDefined();
  });
});
