import { afterEach, beforeEach, describe, expect, test } from "vitest";

import { OWNER } from "./app";
import { startFakeGithub, type FakeGithub } from "./server";

const LIST = "/installation/repositories";
const HOUR = 3_600_000;
/** For a loaded machine, instead of the one second of `expect.poll`. */
const POLL_LIMIT_MS = 15_000;

let fake: FakeGithub;
let token: string;

beforeEach(async () => {
  fake = await startFakeGithub();
  fake.control.load({ repositories: [{ name: "one" }, { name: "two" }] });
  token = fake.installationToken();
});
afterEach(() => fake.close());

const get = (path: string, headers: Record<string, string> = {}, credential = token) =>
  fetch(new URL(path, fake.urls.api), {
    headers: { ...(credential && { authorization: `Bearer ${credential}` }), ...headers },
  });

const counts = (response: Response) =>
  ["limit", "used", "remaining"].map((name) =>
    Number(response.headers.get(`x-ratelimit-${name}`) ?? NaN),
  );

const repo = (name: string) => `/repos/${OWNER.login}/${name}`;

describe("primary limit", () => {
  test("headers count the limit", async () => {
    const first = await get(LIST);
    const second = await get(LIST);
    const reset = Number(first.headers.get("x-ratelimit-reset"));

    expect(counts(first)).toEqual([5_000, 1, 4_999]);
    expect(counts(second)).toEqual([5_000, 2, 4_998]);
    expect(first.headers.get("x-ratelimit-resource")).toBe("core");
    expect(reset - Date.now() / 1000).toBeGreaterThan(3_590);
    expect(reset - Date.now() / 1000).toBeLessThanOrEqual(3_601);
    expect(second.headers.get("x-ratelimit-reset")).toBe(String(reset));
  });

  test.each([
    [20, 5_000],
    [50, 6_500],
    [100, 9_000],
    [200, 12_500],
  ])("with %i repositories it is %i", async (count, limit) => {
    fake.control.load({
      repositories: Array.from({ length: count }, (_, index) => ({ name: `app-${index}` })),
    });

    expect(counts(await get(LIST))[0]).toBe(limit);
  });

  test("belongs to the installation, not to the token", async () => {
    await get(LIST);

    expect(counts(await get(LIST, {}, fake.installationToken()))[1]).toBe(2);
    expect(counts(await get("/app", {}, await fake.appJwt()))[1]).toBe(1);
    expect(counts(await get(repo("one"), {}, ""))).toEqual([60, 1, 59]);
  });

  test("refuses at the edge until the reset, also for requests at the same time", async () => {
    fake.control.setRateLimit({ used: 4_999 });
    const responses = await Promise.all([get(LIST), get(LIST)]);
    const refused = responses.find((response) => response.status !== 200);

    expect(responses.map(({ status }) => status).sort()).toEqual([200, 403]);
    expect(refused && counts(refused)).toEqual([5_000, 5_000, 0]);
    expect(await refused?.json()).toMatchObject({
      message: expect.stringContaining("API rate limit exceeded") as string,
    });
    fake.control.advanceClock({ ms: HOUR });
    const later = await get(LIST, {}, fake.installationToken());
    expect(later.status).toBe(200);
    expect(counts(later)[1]).toBe(1);
  });

  test("can be set, with 429 as the refusal", async () => {
    fake.control.setRateLimit({ limit: 100, used: 100, resetInSeconds: 30, refusalStatus: 429 });
    const refused = await get(LIST);

    expect(refused.status).toBe(429);
    expect(counts(refused)).toEqual([100, 100, 0]);
    fake.control.advanceClock({ ms: 30_000 });
    expect(counts(await get(LIST))).toEqual([100, 1, 99]);
  });

  test("the overview is free and has its own numbers for GraphQL", async () => {
    await get(LIST);
    fake.control.setRateLimit({ resource: "graphql", used: 7 });
    const overview = await get("/rate_limit");

    expect(await overview.json()).toMatchObject({
      resources: {
        core: { limit: 5_000, used: 1, remaining: 4_999 },
        graphql: { limit: 5_000, used: 7, remaining: 4_993 },
      },
    });
    expect(counts(await get(LIST))[1]).toBe(2);
  });
});

describe("conditional requests", () => {
  test("304 for a known ETag costs nothing", async () => {
    const etag = (await get(LIST)).headers.get("etag") ?? "";
    const known = await get(LIST, { "if-none-match": `"other", W/${etag}` });

    expect(etag).toMatch(/^"[\da-f]+"$/);
    expect(known.status).toBe(304);
    expect(await known.text()).toBe("");
    expect(known.headers.get("etag")).toBe(etag);
    expect(counts(known)).toEqual([5_000, 1, 4_999]);
  });

  test("a change gives a new ETag and costs a request", async () => {
    const [one] = fake.control.state().repositories;
    const etag = (await get(repo("one"))).headers.get("etag") ?? "";
    fake.control.updateRepository({ id: one?.id ?? 0, stars: 5 });
    const changed = await get(repo("one"), { "if-none-match": etag });

    expect(changed.status).toBe(200);
    expect(counts(changed)[1]).toBe(2);
  });

  test("Last-Modified works, and an ETag goes first", async () => {
    const response = await get(repo("one"));
    const modified = response.headers.get("last-modified") ?? "";

    expect((await get(repo("one"), { "if-modified-since": modified })).status).toBe(304);
    expect((await get(repo("one"), { "if-modified-since": "never" })).status).toBe(200);
    expect(
      (await get(repo("one"), { "if-modified-since": modified, "if-none-match": '"x"' })).status,
    ).toBe(200);
    expect(
      (await get(repo("one"), { "if-modified-since": new Date(0).toUTCString() })).status,
    ).toBe(200);
  });

  test("ETags can depend on the token, which GitHub does not document", async () => {
    const next = fake.installationToken();
    const etag = (await get(LIST)).headers.get("etag") ?? "";
    expect((await get(LIST, { "if-none-match": etag }, next)).status).toBe(304);

    fake.control.setValidators({ dependOnToken: true });
    const own = (await get(LIST)).headers.get("etag") ?? "";
    expect((await get(LIST, { "if-none-match": own })).status).toBe(304);
    expect((await get(LIST, { "if-none-match": own }, next)).status).toBe(200);
  });

  test("without authorisation a 304 costs a request", async () => {
    const etag = (await get(repo("one"), {}, "")).headers.get("etag") ?? "";
    const known = await get(repo("one"), { "if-none-match": etag }, "");

    expect(known.status).toBe(304);
    expect(counts(known)[1]).toBe(2);
  });
});

describe("secondary limit", () => {
  test("on demand it refuses every request until the time is over", async () => {
    fake.control.startSecondaryLimit({ seconds: 120 });
    const refused = await get(LIST);
    fake.control.advanceClock({ ms: 60_000 });
    const later = await get("/app", {}, await fake.appJwt());

    expect(refused.status).toBe(403);
    expect(refused.headers.get("retry-after")).toBe("120");
    expect(Number(refused.headers.get("x-ratelimit-remaining"))).toBeGreaterThan(0);
    expect(await refused.json()).toMatchObject({
      message: expect.stringContaining("secondary rate limit") as string,
    });
    expect(later.headers.get("retry-after")).toBe("60");
    fake.control.advanceClock({ ms: 60_000 });
    expect((await get(LIST)).status).toBe(200);
  });

  test("it can leave out the time", async () => {
    fake.control.startSecondaryLimit({ seconds: 60, retryAfter: false, refusalStatus: 429 });
    const refused = await get(LIST);

    expect(refused.status).toBe(429);
    expect(refused.headers.has("retry-after")).toBe(false);
  });

  test("900 points in a minute start it", async () => {
    fake.control.setSecondaryLimits({ pointsPerMinute: 3 });
    const statuses = [await get(LIST), await get(LIST), await get(LIST), await get(LIST)].map(
      ({ status }) => status,
    );

    expect(statuses).toEqual([200, 200, 200, 403]);
    fake.control.advanceClock({ ms: 61_000 });
    expect((await get(LIST)).status).toBe(200);
  });

  test("too many requests at the same time start it", async () => {
    fake.control.setSecondaryLimits({ concurrent: 2 });
    fake.control.addFault({
      match: { kind: "repository_list" },
      effect: { type: "delay", ms: 80 },
    });
    const responses = await Promise.all([get(LIST), get(LIST), get(LIST)]);

    expect(responses.map(({ status }) => status).sort()).toEqual([200, 200, 403]);
  });
});

describe("faults", () => {
  const statuses = async (...paths: string[]) => {
    const found: number[] = [];
    for (const path of paths) found.push((await get(path)).status);
    return found;
  };

  test("one repository can fail, also after it was renamed", async () => {
    const [one] = fake.control.state().repositories;
    fake.control.addFault({
      match: { repository: `${OWNER.login}/ONE` },
      effect: { type: "answer", status: 502 },
    });
    fake.control.addFault({
      match: { repository: one?.id },
      effect: { type: "answer", status: 503 },
    });

    expect(await statuses(repo("one"), repo("two"), LIST)).toEqual([502, 200, 200]);
    fake.control.updateRepository({ id: one?.id ?? 0, name: "moved" });
    expect(await statuses(repo("moved"))).toEqual([503]);
  });

  test("one kind of request can fail while others work", async () => {
    fake.control.addFault({
      match: { kind: ["repository", "token"] },
      effect: { type: "answer", status: 500 },
    });

    expect(await statuses(repo("one"), repo("two"), LIST, "/rate_limit")).toEqual([
      500, 500, 200, 200,
    ]);
  });

  test("one page, one method and one service can fail", async () => {
    fake.control.addFault({
      match: { query: { page: "2" }, method: "GET" },
      effect: { type: "answer", status: 502 },
    });
    fake.control.addFault({
      match: { service: "web" },
      effect: { type: "answer", status: 504 },
    });

    expect(await statuses(LIST, `${LIST}?page=2`)).toEqual([200, 502]);
    expect((await fetch(fake.urls.web)).status).toBe(504);
  });

  test("a fault can start later and end, in the same way each time", async () => {
    const run = async () => {
      fake.control.clearFaults();
      fake.control.addFault({
        match: { kind: "repository_list" },
        effect: { type: "answer", status: 502 },
        skip: 1,
        times: 2,
      });
      return statuses(LIST, LIST, LIST, LIST);
    };

    expect(await run()).toEqual([200, 502, 502, 200]);
    expect(await run()).toEqual([200, 502, 502, 200]);
  });

  test("a fault can be removed", async () => {
    const { id } = fake.control.addFault({ match: {}, effect: { type: "answer", status: 502 } });
    expect(await statuses(LIST)).toEqual([502]);
    fake.control.removeFault({ id });
    expect(await statuses(LIST)).toEqual([200]);
  });

  test("an answer can have any body and costs nothing", async () => {
    fake.control.addFault({
      match: {},
      effect: { type: "answer", status: 200, body: { surprise: true }, headers: { "x-test": "1" } },
      times: 1,
    });
    fake.control.addFault({
      match: {},
      effect: { type: "answer", status: 200, body: "<html>" },
      times: 1,
    });
    const object = await get(LIST);
    const text = await get(LIST);

    expect(await object.json()).toEqual({ surprise: true });
    expect(object.headers.get("x-test")).toBe("1");
    expect(object.headers.get("x-github-request-id")).toMatch(/./);
    expect(await text.text()).toBe("<html>");
    expect(counts(await get(LIST))[1]).toBe(1);
  });

  test("a connection can break and an answer can hang", async () => {
    fake.control.addFault({ match: { kind: "repository_list" }, effect: { type: "disconnect" } });
    fake.control.addFault({ match: { kind: "repository" }, effect: { type: "hang" } });
    const hanging = fetch(new URL(repo("one"), fake.urls.api), {
      headers: { authorization: `Bearer ${token}` },
      signal: AbortSignal.timeout(100),
    });

    await expect(get(LIST)).rejects.toThrow("fetch failed");
    await expect(hanging).rejects.toMatchObject({ name: "TimeoutError" });
    expect(fake.control.requests({}).map(({ status }) => status)).toEqual([null, null]);
  });

  test("a slow answer is still a right one", async () => {
    fake.control.addFault({ match: {}, effect: { type: "delay", ms: 60 }, times: 1 });
    const start = performance.now();
    const response = await get(LIST);

    expect(response.status).toBe(200);
    expect(performance.now() - start).toBeGreaterThanOrEqual(55);
  });

  test("closing ends requests that hang", async () => {
    const other = await startFakeGithub();
    other.control.addFault({ match: {}, effect: { type: "hang" } });
    const hanging = fetch(other.urls.api);
    const failure = expect(hanging).rejects.toThrow("fetch failed");
    await expect.poll(() => other.control.requests({}), { timeout: POLL_LIMIT_MS }).toHaveLength(1);
    await other.close();

    await failure;
  }, 20_000);
});
