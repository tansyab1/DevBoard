import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { inspect } from "node:util";
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import { z } from "zod";
import type { Database } from "@/platform/db";
import { createOutboundFetch, OutboundError, type OutboundFetch } from "@/platform/http/outbound";
import { createLogger } from "@/platform/logging";
import { startFakeGithub, type FakeGithub } from "@/tools/fake-github/server";
import { createBreaker } from "./breaker";
import {
  createGateway,
  GatewayError,
  isOutageFailure,
  type Breaker,
  type GatewayOptions,
  type GatewayParts,
  type GraphqlRequest,
  type Outcome,
  type RequestInfo,
  type Reservation,
  type RestRequest,
  type Suspicion,
} from "./gateway";
import { createPauseRecorder, createProbe } from "./probe";
import { noContentSchema, rateLimitSchema } from "./schemas";
import type { InstallationTokens } from "./tokens";

const NOW = Date.parse("2026-12-29T12:00:00Z");
const HOUR = 3_600_000;
const APP_ID = "0f8fad5b-d9cb-469f-a165-70867728950e";
/** Stands for every text of GitHub or of a private repository. */
const MARKER = "marker-private-text";

let fake: FakeGithub;
let token: string;
let tokens: InstallationTokens & { drop: ReturnType<typeof vi.fn<InstallationTokens["drop"]>> };
let outbound: OutboundFetch;
let time: number;
let waits: number[];
let lines: string[];
/** What happened, in order. */
let steps: string[];
let outcomes: Outcome[];
let reserved: RequestInfo[];
let suspicions: Suspicion[];
let reservation: (settle: (outcome: Outcome) => Promise<void>) => Reservation;
let breaker: Breaker;
let sendProbe: Parameters<GatewayParts["createProbe"]>[0]["send"];

const parts: GatewayParts = {
  createPauseRecorder,
  createProbe: (options) => {
    sendProbe = options.send;
    return createProbe(options);
  },
  createBudget: () => ({
    reserve: (request) => {
      steps.push("reserve");
      reserved.push(request);
      const settle = (outcome: Outcome) => {
        steps.push("settle");
        outcomes.push(outcome);
        return Promise.resolve();
      };
      return Promise.resolve(reservation(settle));
    },
  }),
  createBreaker: () => ({
    admit: (request) => {
      steps.push("admit");
      return breaker.admit(request);
    },
    test: (suspicion) => {
      steps.push("test");
      suspicions.push(suspicion);
      return breaker.test(suspicion);
    },
  }),
};

const recordedFetch: OutboundFetch = (url, init) => {
  steps.push("send");
  return outbound(url, init);
};

const options = (): GatewayOptions => ({
  config: { githubApiUrl: fake.urls.api },
  fetch: recordedFetch,
  tokens,
  database: {} as Database,
  clock: {
    now: () => time,
    wait: (ms, signal) => {
      waits.push(ms);
      time += ms;
      return signal?.aborted ? Promise.reject(new Error("stopped")) : Promise.resolve();
    },
  },
  random: () => 0.5,
  log: createLogger((line) => lines.push(line)),
  onResume: () => {},
});
const gateway = () => createGateway(options(), parts);

beforeEach(async () => {
  fake = await startFakeGithub();
  token = fake.installationToken();
  tokens = {
    get: () => Promise.resolve(token),
    drop: vi.fn<InstallationTokens["drop"]>(() => Promise.resolve([])),
  };
  outbound = createOutboundFetch({
    environment: "test",
    githubApiUrl: fake.urls.api,
    githubWebUrl: fake.urls.web,
  });
  time = NOW;
  [waits, lines, steps, outcomes, reserved, suspicions] = [[], [], [], [], [], []];
  reservation = (settle) => ({ isGranted: true, settle });
  breaker = { admit: () => true, test: () => Promise.resolve("closed") };
});
afterEach(() => fake.close());

/** The first repository of the fake. */
function repository() {
  const { accounts, repositories } = fake.control.state();
  const [found] = repositories;
  const owner = accounts.find(({ id }) => id === found?.ownerId)?.login;
  if (!found || owner === undefined) throw new Error("The fake has no repository");
  return { id: found.id, owner, name: found.name, appId: APP_ID };
}

const repositorySchema = z.looseObject({ id: z.int(), name: z.string() });
type Read = RestRequest<z.infer<typeof repositorySchema>>;
const readRepository = (change: Partial<Omit<Read, "validator">> = {}) => ({
  route: "GET /repos/{owner}/{repo}" as const,
  repository: repository(),
  purpose: "scheduled" as const,
  schema: repositorySchema,
  ...change,
});

type Fault = Parameters<FakeGithub["control"]["addFault"]>[0];
/** The next requests get this instead of the right answer. */
const fail = (effect: Fault["effect"], times?: number) =>
  fake.control.addFault({ match: {}, effect, ...(times !== undefined && { times }) });
const answerWith = (
  status: number,
  more: { body?: unknown; headers?: Record<string, string> } = {},
) => fail({ type: "answer", status, ...more });

const failureOf = async (request: Promise<unknown>): Promise<GatewayError> => {
  const error: unknown = await request.then(
    () => undefined,
    (reason: unknown) => reason,
  );
  if (!(error instanceof GatewayError)) throw new Error(`No GatewayError: ${inspect(error)}`);
  return error;
};
const sent = () => steps.filter((step) => step === "send").length;
const logged = () => lines.map((line) => JSON.parse(line) as Record<string, unknown>);

describe("answers", () => {
  test("a read gives the checked data", async () => {
    const answer = await gateway().rest(readRepository());

    expect(answer).toMatchObject({
      isChanged: true,
      data: { id: repository().id, name: repository().name },
      nextPage: null,
    });
    expect(answer.validator.etag).toMatch(/^"/);
  });

  test("a 304 returns unchanged", async () => {
    const { validator } = await gateway().rest(readRepository());

    const again = await gateway().rest({ ...readRepository(), validator });

    expect(again).toEqual({ isChanged: false });
    expect(outcomes.at(-1)).toMatchObject({ isSent: true, status: 304 });
    expect(fake.control.requests({}).at(-1)).toMatchObject({ isConditional: true, status: 304 });
  });

  test("a date alone works as a validator, and data that changed comes with a new one", async () => {
    const conditional: (string | null)[] = [];
    const seen = outbound;
    outbound = (url, init) => {
      const headers = new Headers(init?.headers);
      conditional.push(headers.get("if-modified-since"), headers.get("if-none-match"));
      return seen(url, init);
    };
    const lastModified = new Date("2001-02-03T04:05:06Z");

    const answer = await gateway().rest({
      ...readRepository(),
      validator: { etag: null, lastModified },
    });

    expect(conditional).toEqual(["Sat, 03 Feb 2001 04:05:06 GMT", null]);
    expect(answer).toMatchObject({ isChanged: true });
  });

  test.each([undefined, null, { etag: null, lastModified: null }])(
    "a 304 that nobody asked for is no answer (%o)",
    async (validator) => {
      answerWith(304);
      const error = await failureOf(gateway().rest({ ...readRepository(), validator }));
      expect(error).toMatchObject({ code: "invalid_response", status: 304 });
    },
  );

  test("a renamed repository is followed, and shows its ID", async () => {
    const request = readRepository();
    const { id } = repository();
    fake.control.updateRepository({ id, name: "renamed" });

    const { data } = await gateway().rest(request);

    expect(data).toMatchObject({ id, name: "renamed" });
  });

  test("an answer that breaks the schema fails with a code", async () => {
    answerWith(200, { body: { id: MARKER, name: token } });

    const error = await failureOf(gateway().rest(readRepository()));

    expect(error).toMatchObject({ code: "invalid_response", status: 200 });
    expect(logged()).toMatchObject([{ level: "warn", code: "invalid_response", status: 200 }]);
    expect(sent()).toBe(1);
  });

  test.each([
    ["a body that is no JSON", 200, { "content-type": "application/json" }],
    ["a content type that cannot be read", 200, { "content-type": ";;=" }],
    ["a redirect without an address", 302, {}],
  ])("%s fails with invalid_response", async (_name, status, headers) => {
    answerWith(status, { body: "<not json", headers });
    const error = await failureOf(gateway().rest(readRepository()));
    expect(error).toMatchObject({ code: "invalid_response", status });
  });

  test("the two schemas of this module fit the answers of the fake", async () => {
    const limits = await gateway().rest({
      route: "GET /rate_limit",
      purpose: "probe",
      schema: rateLimitSchema,
    });
    expect(limits.data.resources.core.limit).toBeGreaterThan(0);

    const revoked = await gateway().rest({
      route: "DELETE /installation/token",
      purpose: "revoke",
      schema: noContentSchema,
      credential: token,
    });
    expect(revoked.data).toBe("");
    expect(await failureOf(gateway().rest(readRepository()))).toMatchObject({
      code: "token_refused",
    });
  });
});

describe("retries", () => {
  const RETRIED: [string, Fault["effect"]][] = [
    ["502", { type: "answer", status: 502 }],
    ["503", { type: "answer", status: 503 }],
    ["504", { type: "answer", status: 504 }],
    ["a network error", { type: "disconnect" }],
  ];

  test.each(RETRIED)(
    "reads are retried twice after 502, 503, 504 and network errors: %s",
    async (_name, effect) => {
      fail(effect);
      const error = await failureOf(gateway().rest(readRepository()));

      expect(sent()).toBe(3);
      expect(isOutageFailure(error)).toBe(true);
      // Doubled each time, and the random part is between half and all of it.
      expect(waits).toEqual([750, 1_500]);
      expect(outcomes).toHaveLength(3);
    },
  );

  test.each(RETRIED)("the third attempt may succeed: %s", async (_name, effect) => {
    fail(effect, 2);
    await expect(gateway().rest(readRepository())).resolves.toMatchObject({ isChanged: true });
    expect(steps).not.toContain("test");
  });

  test("a query is a read too", async () => {
    fail({ type: "answer", status: 502 }, 1);
    await gateway().graphql(readByQuery());
    expect(sent()).toBe(2);
  });

  test.each([400, 401, 403, 404, 410, 422, 500, 501])("%i is not retried", async (status) => {
    answerWith(status);
    const error = await failureOf(gateway().rest(readRepository()));
    expect(error.status).toBe(status);
    expect(sent()).toBe(1);
    expect(waits).toEqual([]);
  });

  test("422 is not retried", async () => {
    answerWith(422, { body: { message: MARKER } });
    const error = await failureOf(gateway().rest(readRepository()));
    expect(error).toMatchObject({ code: "refused", status: 422 });
    expect(sent()).toBe(1);
    expect(steps).not.toContain("test");
  });

  test("a timeout is not retried, but can be an outage", async () => {
    outbound = () => Promise.reject(new OutboundError("timeout", "api.github.com"));
    const error = await failureOf(gateway().rest(readRepository()));
    expect(error).toMatchObject({ code: "timeout", status: undefined });
    expect(sent()).toBe(1);
    expect(steps.at(-1)).toBe("test");
  });

  test("a change is never repeated", async () => {
    fail({ type: "answer", status: 502 });
    const change = { purpose: "revoke", schema: noContentSchema, credential: token } as const;
    await failureOf(gateway().rest({ ...change, route: "DELETE /installation/token" }));
    await failureOf(
      gateway().rest({ ...change, route: "POST /app/installations/1/access_tokens" }),
    );
    expect(sent()).toBe(2);
  });

  test("an app that keeps failing gets one attempt", async () => {
    fail({ type: "answer", status: 502 });
    await failureOf(gateway().rest(readRepository({ mayRetry: false })));
    expect(sent()).toBe(1);
  });

  test("a new token is used for the next attempt", async () => {
    const get = vi.spyOn(tokens, "get");
    fail({ type: "answer", status: 502 }, 1);
    await gateway().rest(readRepository());
    expect(get).toHaveBeenCalledTimes(2);
  });

  test("a caller that stops ends the wait before a retry", async () => {
    fail({ type: "answer", status: 502 });
    const controller = new AbortController();
    const seen = outbound;
    outbound = async (url, init) => {
      const answer = await seen(url, init);
      controller.abort(new Error("the job was stopped"));
      return answer;
    };
    const request = gateway().rest(readRepository({ signal: controller.signal }));
    await expect(request).rejects.toThrow("stopped");
    expect(sent()).toBe(1);
  });

  test("a caller that stops during a request gets its own reason, and no test starts", async () => {
    const reason = new Error("the job was stopped");
    const controller = new AbortController();
    fail({ type: "hang" });
    const seen = outbound;
    outbound = (url, init) => {
      const answer = seen(url, init);
      controller.abort(reason);
      return answer;
    };
    const request = gateway().rest(readRepository({ signal: controller.signal }));
    await expect(request).rejects.toBe(reason);
    expect(steps).toEqual(["admit", "reserve", "admit", "send", "settle"]);
    expect(outcomes).toEqual([{ isSent: true, status: null, numbers: null, hit: null }]);
  });
});

describe("the parts", () => {
  test("each request passes reserve, admit, send and settle in this order", async () => {
    fail({ type: "answer", status: 502 }, 1);
    await gateway().rest(readRepository());

    const once = ["admit", "reserve", "admit", "send", "settle"];
    expect(steps).toEqual([...once, ...once]);
    expect(reserved[0]).toEqual({
      purpose: "scheduled",
      resource: "rest",
      cost: 1,
      repository: repository(),
    });
    const numbers = { limit: 5_000, used: 1, remaining: 4_999 };
    expect(outcomes).toMatchObject([
      { isSent: true, status: 502, numbers: null, hit: null },
      { isSent: true, status: 200, numbers, hit: null },
    ]);
  });

  test("the stubs let every request pass", async () => {
    const stubs = createGateway(options(), { ...parts, createProbe, createBreaker });
    await expect(stubs.rest(readRepository())).resolves.toMatchObject({ isChanged: true });

    // Without a test that failed, a failure is one of the app.
    fail({ type: "answer", status: 502 });
    expect(await failureOf(stubs.rest(readRepository()))).toMatchObject({ code: "server_error" });

    const [pauses, probe] = [
      createPauseRecorder(options()),
      createProbe({ ...options(), send: () => Promise.reject(new Error("sent")) }),
    ];
    await expect(probe.apps()).resolves.toEqual([]);
    await expect(probe.ask(readRepository())).resolves.toBe(true);
    await expect(probe.askRateLimit()).resolves.toBe(true);
    await expect(pauses.started("outage", new Date(NOW))).resolves.toBeUndefined();
    await expect(pauses.becamePartial()).resolves.toBeUndefined();
    await expect(pauses.ended("outage", new Date(NOW))).resolves.toBeUndefined();
    const breakerStub = createBreaker({ ...options(), pauses, probe });
    expect(breakerStub.admit({} as RequestInfo)).toBe(true);
  });

  test("the budget of the product lets nothing leave without a database", async () => {
    await expect(createGateway(options()).rest(readRepository())).rejects.toThrow(TypeError);
    expect(sent()).toBe(0);
  });

  test.each([
    ["budget", "no_budget"],
    ["rate_limit", "rate_limited"],
  ] as const)("without room (%s) nothing leaves", async (reason, code) => {
    const expectedAt = new Date(NOW + HOUR);
    reservation = () => ({ isGranted: false, reason, expectedAt });

    const error = await failureOf(gateway().rest(readRepository()));

    expect(error).toMatchObject({ code, expectedAt });
    expect(steps).toEqual(["admit", "reserve"]);
  });

  test("an open breaker lets nothing out", async () => {
    breaker = { ...breaker, admit: () => false };
    const error = await failureOf(gateway().rest(readRepository()));
    expect(error.code).toBe("github_unavailable");
    expect(steps).toEqual(["admit"]);
  });

  test("a failure waits for the test, which knows when the first attempt started", async () => {
    fail({ type: "answer", status: 502 });
    const request = readRepository();

    const error = await failureOf(gateway().rest(request));

    expect(error).toMatchObject({ code: "server_error", status: 502 });
    expect(steps.filter((step) => step === "test")).toHaveLength(1);
    expect(steps.at(-1)).toBe("test");
    expect(suspicions).toEqual([{ request, failedAt: NOW }]);
  });

  test("a test without an answer makes it an outage, which is no failure of the app", async () => {
    breaker = { ...breaker, test: () => Promise.resolve("open") };
    fail({ type: "answer", status: 500 });
    const error = await failureOf(gateway().rest(readRepository()));
    expect(error.code).toBe("github_unavailable");
  });

  test.each(["enrich", "star_history", "probe", "revoke"] as const)(
    "a failure of the kind %s starts no test",
    async (purpose) => {
      fail({ type: "answer", status: 502 });
      await failureOf(gateway().rest(readRepository({ purpose })));
      expect(steps).not.toContain("test");
    },
  );

  test("the probe sends through the same steps, for another repository", async () => {
    gateway();
    await sendProbe({ ...readRepository(), purpose: "probe", mayRetry: false });
    await sendProbe(readByQuery());
    const once = ["admit", "reserve", "admit", "send", "settle"];
    expect(steps).toEqual([...once, ...once]);
  });
});

describe("limits of GitHub", () => {
  const primary = {
    "x-ratelimit-resource": "core",
    "x-ratelimit-limit": "5000",
    "x-ratelimit-used": "5000",
    "x-ratelimit-remaining": "0",
    "x-ratelimit-reset": String((NOW + HOUR) / 1_000),
    date: new Date(NOW).toUTCString(),
  };
  const words = { message: "You have exceeded a secondary rate limit." };

  test.each([
    ["primary, 403", 403, primary, {}, "primary", NOW + HOUR],
    ["primary, 429", 429, primary, {}, "primary", NOW + HOUR],
    ["primary, no reset", 403, { "x-ratelimit-remaining": "0" }, {}, "primary", null],
    ["secondary, 403", 403, { "retry-after": "120" }, {}, "secondary", NOW + 120_000],
    ["secondary, 429 alone", 429, {}, {}, "secondary", null],
    ["secondary, only named", 403, {}, words, "secondary", null],
    ["secondary, until the reset", 403, primary, words, "secondary", NOW + HOUR],
    ["a date in retry-after", 429, { "retry-after": "soon" }, {}, "secondary", null],
  ] as const)("%s", async (_name, status, headers, body, kind, retryAt) => {
    answerWith(status, { headers, body });

    const error = await failureOf(gateway().rest(readRepository()));

    expect(error).toMatchObject({ code: "rate_limited", status });
    expect(error.expectedAt?.getTime() ?? null).toBe(retryAt);
    expect(outcomes).toMatchObject([{ isSent: true, status, hit: { kind, retryAt } }]);
    expect(steps).toEqual(["admit", "reserve", "admit", "send", "settle"]);
  });

  test("the numbers of the limit reach the budget", async () => {
    fake.control.setRateLimit({ used: 5_000 });
    await failureOf(gateway().rest(readRepository()));
    expect(outcomes).toMatchObject([
      { numbers: { limit: 5_000, used: 5_000, remaining: 0 }, hit: { kind: "primary" } },
    ]);
  });

  test("a 403 that speaks of no limit is a refusal", async () => {
    answerWith(403, { body: { message: "Resource not accessible by integration" } });
    const error = await failureOf(gateway().rest(readRepository()));
    expect(error).toMatchObject({ code: "forbidden", status: 403 });
    expect(outcomes).toMatchObject([{ hit: null }]);
  });

  test("a query that meets the limit is told so with a 200", async () => {
    fake.control.setRateLimit({ resource: "graphql", used: 5_000 });
    const error = await failureOf(gateway().graphql(readByQuery()));
    expect(error).toMatchObject({ code: "rate_limited", status: 200 });
    expect(outcomes).toMatchObject([{ status: 200, hit: { kind: "primary" } }]);
  });

  test("data that speaks of a rate limit is data", async () => {
    answerWith(200, { body: { id: 1, name: "a", message: "rate limit" } });
    await expect(gateway().rest(readRepository())).resolves.toMatchObject({ isChanged: true });
  });
});

const QUERY = `query RepositoryId($owner: String!, $name: String!) {
  repository(owner: $owner, name: $name) { databaseId }
}`;
const readByQuery = (change: Partial<GraphqlRequest> = {}) => ({
  operation: "RepositoryId",
  query: QUERY,
  repository: repository(),
  purpose: "webhook" as const,
  schema: z.object({ repository: z.object({ databaseId: z.int() }) }),
  ...change,
});

describe("GraphQL", () => {
  test("a query gives the checked data, and its cost is reserved on its own limit", async () => {
    const data = await gateway().graphql(readByQuery({ cost: 3 }));
    expect(data).toEqual({ repository: { databaseId: repository().id } });
    expect(reserved).toMatchObject([{ resource: "graphql", cost: 3, purpose: "webhook" }]);
    expect(outcomes).toMatchObject([{ status: 200, numbers: { used: 1 } }]);
  });

  test("other variables go with those of the repository, and one point is expected", async () => {
    let body: unknown;
    const seen = outbound;
    outbound = (url, init) => {
      body = JSON.parse(init?.body as string);
      return seen(url, init);
    };
    const { owner, name } = repository();
    await gateway().graphql(readByQuery({ variables: { after: "x" } }));
    expect(body).toEqual({
      query: QUERY,
      operationName: "RepositoryId",
      variables: { after: "x", owner, name },
    });
    expect(reserved).toMatchObject([{ cost: 1 }]);
  });

  test("an answer with errors fails with their types, also if it has data", async () => {
    const errors = [
      { type: "NOT_FOUND", message: MARKER },
      { type: `private ${MARKER}`, message: MARKER },
      { message: MARKER },
    ];
    answerWith(200, { body: { data: { repository: { databaseId: 1 } }, errors } });

    const error = await failureOf(gateway().graphql(readByQuery()));

    expect(error).toMatchObject({ code: "graphql_errors", errorTypes: ["NOT_FOUND"] });
    expect(inspect(error)).not.toContain(MARKER);
    expect(steps).not.toContain("test");
  });

  test.each([{ data: { repository: null } }, { data: null }, [], "text"])(
    "data of another form fails with a code (%o)",
    async (body) => {
      answerWith(200, { body });
      const error = await failureOf(gateway().graphql(readByQuery()));
      expect(error.code).toBe("invalid_response");
    },
  );
});

describe("a token that GitHub refuses", () => {
  test("ten requests that fail with the same token call drop() once", async () => {
    token = "ghs_unknown_token";
    const one = gateway();
    const ends = await Promise.all(
      Array.from({ length: 10 }, () => failureOf(one.rest(readRepository()))),
    );
    expect(ends.map(({ code }) => code)).toEqual(Array(10).fill("token_refused"));
    expect(tokens.drop).toHaveBeenCalledTimes(1);
    expect(sent()).toBe(10);
  });

  test("a late 401 does not drop the token that has replaced the failed one", async () => {
    const one = gateway();
    const good = token;
    token = "ghs_unknown_token";
    await failureOf(one.rest(readRepository()));
    token = good;
    await one.rest(readRepository());
    token = "ghs_unknown_token";
    await failureOf(one.rest(readRepository()));
    expect(tokens.drop).toHaveBeenCalledTimes(1);
  });

  test("the next failed token is dropped too, and a query counts like a read", async () => {
    const one = gateway();
    token = "ghs_unknown_token";
    await failureOf(one.rest(readRepository()));
    token = "ghs_another_token";
    await failureOf(one.graphql(readByQuery()));
    expect(tokens.drop).toHaveBeenCalledTimes(2);
  });

  test("the request does not wait for drop()", async () => {
    tokens.drop.mockReturnValue(new Promise(() => {}));
    token = "ghs_unknown_token";
    const error = await failureOf(gateway().rest(readRepository()));
    expect(error).toMatchObject({ code: "token_refused", status: 401 });
  });

  test("a 401 to a JWT, or to a token that is given back, drops nothing", async () => {
    const get = vi.spyOn(tokens, "get");
    const error = await failureOf(
      gateway().rest({
        route: "DELETE /installation/token",
        purpose: "revoke",
        schema: noContentSchema,
        credential: "ghs_unknown_token",
      }),
    );
    expect(error.code).toBe("unauthorized");
    expect(get).not.toHaveBeenCalled();
    expect(tokens.drop).not.toHaveBeenCalled();
  });

  test("without a token nothing is reserved, and the error of the token arrives as it is", async () => {
    const reason = new Error("no token");
    tokens = { ...tokens, get: () => Promise.reject(reason) };
    await expect(gateway().rest(readRepository())).rejects.toBe(reason);
    expect(steps).toEqual(["admit"]);
  });
});

describe("logs and errors", () => {
  test("x-github-request-id is logged", async () => {
    answerWith(200, {
      body: { id: 1, name: "a" },
      headers: { "x-github-request-id": "C0FF:3A:1B2" },
    });
    await gateway().rest(readRepository());
    expect(logged()).toMatchObject([
      {
        level: "info",
        githubRequestId: "C0FF:3A:1B2",
        route: "GET /repos/{owner}/{repo}",
        purpose: "scheduled",
        appId: APP_ID,
        status: 200,
        durationMs: 0,
      },
    ]);
  });

  test("it is logged for a failure too, and text in its place is not", async () => {
    answerWith(404, { headers: { "x-github-request-id": "AB12" } });
    await failureOf(gateway().rest(readRepository()));
    fake.control.clearFaults();
    answerWith(404, { headers: { "x-github-request-id": `no id, ${MARKER}` } });
    await failureOf(gateway().rest(readRepository()));

    expect(logged()).toMatchObject([
      { level: "warn", githubRequestId: "AB12", code: "not_found" },
      { level: "warn", code: "not_found" },
    ]);
    expect(lines.join()).not.toContain(MARKER);
  });

  test("a query is logged with the name of its operation", async () => {
    await gateway().graphql(readByQuery());
    expect(logged()).toMatchObject([{ route: "POST /graphql", operation: "RepositoryId" }]);
  });

  const EFFECTS: [string, () => void][] = [
    ["a refusal that repeats the token", () => answerWith(422, { body: echo() })],
    ["a wrong token", () => answerWith(401, { body: echo() })],
    ["an outage", () => answerWith(502, { body: echo() })],
    ["an answer of the wrong form", () => answerWith(200, { body: [echo()] })],
    ["a broken connection", () => fail({ type: "disconnect" })],
    ["another host", () => answerWith(302, { headers: { location: `https://a.test/${token}` } })],
    [
      "an unknown error of the sender",
      () => {
        outbound = () => Promise.reject(new TypeError(`${MARKER} ${token}`));
      },
    ],
  ];
  const echo = () => ({ message: `${MARKER} ${token}`, errors: [{ message: token }] });

  test.each(EFFECTS)("%s leaves no token, text or name behind", async (_name, prepare) => {
    prepare();
    const printed = [vi.spyOn(console, "warn"), vi.spyOn(console, "error")];

    const error = await failureOf(gateway().rest(readRepository()));

    const texts = [inspect(error, { depth: Infinity, showHidden: true }), ...lines, ...steps];
    for (const secret of [token, MARKER, repository().name]) {
      expect(texts.join("\n")).not.toContain(secret);
    }
    for (const print of printed) expect(print).not.toHaveBeenCalled();
  });

  test.each([
    ["network", "network"],
    ["timeout", "timeout"],
    ["too_large", "invalid_response"],
    ["redirect_refused", "invalid_response"],
    ["too_many_redirects", "invalid_response"],
    ["not_allowed", "invalid_request"],
    ["invalid_request", "invalid_request"],
  ] as const)("%s of the outbound module becomes %s, with its cause", async (code, expected) => {
    const cause = new OutboundError(code, "api.github.com");
    outbound = () => Promise.reject(cause);
    const error = await failureOf(gateway().rest(readRepository()));
    expect(error).toMatchObject({ code: expected, cause });
    expect(isOutageFailure(error)).toBe(code === "network" || code === "timeout");
  });

  test("Octokit does not print the address of an endpoint that will end", async () => {
    const printed = vi.spyOn(console, "warn").mockImplementation(() => {});
    answerWith(200, { body: { id: 1, name: "a" }, headers: { deprecation: "true" } });
    await gateway().rest(readRepository());
    expect(printed).not.toHaveBeenCalled();
  });

  test("every request names DevBoard, the version of the API and the token", async () => {
    let headers = new Headers();
    const seen = outbound;
    outbound = (url, init) => {
      headers = new Headers(init?.headers);
      return seen(url, init);
    };
    await gateway().rest(readRepository());
    expect(Object.fromEntries(headers)).toMatchObject({
      accept: "application/vnd.github+json",
      authorization: `Bearer ${token}`,
      "user-agent": "DevBoard",
      "x-github-api-version": "2026-03-10",
    });
  });

  test("an unknown error is no outage", () => {
    expect(isOutageFailure(new Error("network"))).toBe(false);
  });
});

test("no other module imports Octokit", () => {
  const root = process.cwd();
  const files = [
    "app",
    "components",
    "db",
    "features",
    "hooks",
    "i18n",
    "lib",
    "platform",
    "worker",
  ]
    .flatMap((folder) =>
      readdirSync(join(root, folder), { recursive: true, encoding: "utf8" }).map((file) =>
        join(folder, file),
      ),
    )
    .filter((file) => /\.(?:ts|tsx|mjs)$/.test(file) && !/\.test\.tsx?$/.test(file));
  const importers = files.filter((file) =>
    readFileSync(join(root, file), "utf8").includes('"@octokit/'),
  );
  expect(importers).toEqual(["platform/github/gateway.ts"]);
});
