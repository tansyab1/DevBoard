import { beforeEach, describe, expect, test, vi } from "vitest";
import { z } from "zod";
import type { Database } from "@/platform/db";
import { createLogger } from "@/platform/logging";
import type {
  Breaker,
  GithubRequest,
  PauseRecorder,
  Probe,
  ProbeApp,
  Purpose,
  Repository,
} from "../gateway";
import { createBreaker } from ".";

const NOW = Date.parse("2026-12-29T12:00:00Z");
const SECOND = 1_000;
const at = (ms: number) => new Date(NOW + ms);

/** Who a test request went to. `same`: the request was repeated without another repository. */
type Asked = string;

interface Sleeper {
  /** On a clock that never jumps. */
  readonly at: number;
  readonly ms: number;
  readonly wake: () => void;
  readonly reject: (error: Error) => void;
}

/** The wall clock. */
let time: number;
/** Time that has really passed. */
let elapsed: number;
let sleepers: readonly Sleeper[];
/** The worker stops: every wait ends with an error. */
let isStopped: boolean;
let refusals: number;
let apps: readonly ProbeApp[];
/** Whether GitHub answers a test request. A promise keeps it waiting. */
let answers: (asked: Asked, request: GithubRequest) => boolean | Promise<boolean>;
let answersRateLimit: () => boolean | Promise<boolean>;
let random: () => number;
/** What the breaker asked for, in order. */
let asked: Asked[];
let requests: GithubRequest[];
/** What the breaker had stored, in order. */
let rows: unknown[][];
let lines: string[];
let readApps: Probe["apps"];
let pauses: PauseRecorder;
const onResume = vi.fn<() => void>();

beforeEach(() => {
  [time, elapsed, isStopped, refusals] = [NOW, 0, false, 0];
  [sleepers, asked, requests, rows, lines] = [[], [], [], [], []];
  apps = healthyApps(10);
  answers = () => false;
  answersRateLimit = () => false;
  random = seeded(1);
  readApps = () => Promise.resolve(apps);
  pauses = {
    started: (...row) => store("started", ...row),
    becamePartial: () => store("becamePartial"),
    ended: (...row) => store("ended", ...row),
  };
  onResume.mockReset();
});

const store = (...row: unknown[]) => {
  rows.push(row);
  return Promise.resolve();
};

const breaker = (): Breaker =>
  createBreaker({
    database: {} as Database,
    clock: {
      now: () => time,
      wait: (ms, signal) =>
        new Promise((wake, reject) => {
          // Then it stays silent, so that a breaker that goes on after the stop fails and does not hang.
          if (isStopped) return refusals++ < 5 ? reject(new Error("stopped")) : undefined;
          const own: Sleeper = { at: elapsed + ms, ms, wake, reject };
          sleepers = [...sleepers, own];
          signal?.addEventListener("abort", () => {
            sleepers = sleepers.filter((sleeper) => sleeper !== own);
            reject(new Error("aborted"));
          });
        }),
    },
    random: () => random(),
    log: createLogger((line) => lines.push(line)),
    onResume,
    pauses,
    probe: {
      apps: () => readApps(),
      ask: async (request, repository) => {
        const name = repository?.name ?? "same";
        asked.push(name);
        requests.push(request);
        return answers(name, request);
      },
      askRateLimit: async () => {
        asked.push("rate_limit");
        return answersRateLimit();
      },
    },
  });

/** Everything that waits for nothing but promises has run. */
const settled = () => new Promise<void>((resolve) => setImmediate(resolve));

async function pass(ms: number) {
  await settled();
  time += ms;
  elapsed += ms;
  const due = sleepers.filter((sleeper) => sleeper.at <= elapsed);
  sleepers = sleepers.filter((sleeper) => sleeper.at > elapsed);
  for (const { wake } of due) wake();
  await settled();
}

async function stop() {
  isStopped = true;
  for (const { reject } of sleepers) reject(new Error("stopped"));
  sleepers = [];
  await settled();
}

/** Mulberry32: the same seed gives the same numbers. */
function seeded(seed: number): () => number {
  let state = seed;
  return () => {
    state = (state + 0x6d2b79f5) | 0;
    let mixed = Math.imul(state ^ (state >>> 15), 1 | state);
    mixed = (mixed + Math.imul(mixed ^ (mixed >>> 7), 61 | mixed)) ^ mixed;
    return ((mixed ^ (mixed >>> 14)) >>> 0) / 2 ** 32;
  };
}

function appOf(number: number, change: Partial<ProbeApp> = {}): ProbeApp {
  return {
    appId: `id-${number}`,
    owner: "octo",
    name: `app-${number}`,
    visibility: "visible",
    lastSyncedAt: new Date(NOW),
    consecutiveFailures: 0,
    ...change,
  };
}
const healthyApps = (count: number) => Array.from({ length: count }, (_, index) => appOf(index));

const issuesOf = (repository: Repository, purpose: Purpose = "scheduled"): GithubRequest => ({
  route: "GET /repos/{owner}/{repo}/issues",
  repository,
  purpose,
  schema: z.unknown(),
});
const repositoryList: GithubRequest = {
  route: "GET /installation/repositories",
  purpose: "reconcile",
  schema: z.unknown(),
};

const FAILED: ProbeApp = appOf(0);
const fail = (target: Breaker, request = issuesOf(FAILED), failedAt = NOW) =>
  target.test({ request, failedAt });
const admits = (target: Breaker, purpose: Purpose = "scheduled") =>
  target.admit({ purpose, resource: "rest", cost: 1, repository: FAILED });
/** What was asked since the last call. */
const newlyAsked = () => asked.splice(0);

describe("the first test", () => {
  test.each([
    ["step 1", 2],
    ["step 2", 5],
  ])("one answer in step 1 or step 2 keeps it closed (%s)", async (_name, count) => {
    answers = () => asked.length === count;
    const target = breaker();

    await expect(fail(target)).resolves.toBe("closed");

    expect(asked).toHaveLength(count);
    expect(admits(target)).toBe(true);
    expect(onResume).not.toHaveBeenCalled();
  });

  test("no answer opens it", async () => {
    const target = breaker();

    await expect(fail(target)).resolves.toBe("open");

    expect(asked).toHaveLength(6);
    expect(new Set(asked).size).toBe(6);
    expect(asked.at(-1)).toBe("rate_limit");
    expect(admits(target)).toBe(false);
  });

  test("2 requests start together, and 3 more only after both got no answer", async () => {
    const ends: ((answer: boolean) => void)[] = [];
    answers = () => new Promise((resolve) => ends.push(resolve));
    const result = fail(breaker());

    await settled();
    expect(asked).toHaveLength(2);
    ends[0]?.(false);
    await settled();
    expect(asked).toHaveLength(2);
    ends[1]?.(false);
    await settled();
    expect(asked).toHaveLength(5);
    // The first answer decides, while others still wait.
    ends[4]?.(true);
    await expect(result).resolves.toBe("closed");
  });

  test("the test repeats the kind of request that failed", async () => {
    const { signal } = new AbortController();
    const request = { ...issuesOf(FAILED), parameters: { state: "open" }, signal };
    await fail(breaker(), request);

    expect(requests).toHaveLength(5);
    // The signal belongs to the sync that failed, and a test must not end with it.
    for (const sent of requests) {
      expect(sent).toEqual({ ...request, signal: expect.any(AbortSignal) as unknown });
      expect(sent.signal).not.toBe(signal);
    }
  });

  test("only healthy apps are asked: hidden, failing and never synced apps and the app itself are not", async () => {
    apps = [
      FAILED,
      appOf(1, { visibility: "hidden" }),
      appOf(2, { consecutiveFailures: 1 }),
      appOf(3, { lastSyncedAt: null }),
      appOf(4),
      appOf(5),
    ];
    await fail(breaker());
    expect(asked.toSorted()).toEqual(["app-4", "app-5", "rate_limit"]);
  });

  test("a seeded random source gives the same 5 apps again, and 1,000 choices leave no healthy app out", async () => {
    const healthy = healthyApps(178);
    const others = Array.from({ length: 20 }, (_, index) =>
      appOf(200 + index, { consecutiveFailures: 1 }),
    );
    apps = [
      ...healthy,
      ...others,
      appOf(300, { visibility: "hidden" }),
      appOf(301, { lastSyncedAt: null }),
    ];
    const choose = async () => {
      newlyAsked();
      await fail(breaker());
      return newlyAsked().slice(0, 5);
    };
    random = seeded(7);
    const first = await choose();
    random = seeded(7);
    expect(await choose()).toEqual(first);
    expect(new Set(first).size).toBe(5);

    const chosen = new Set<string>();
    for (let round = 0; round < 1_000; round++) for (const name of await choose()) chosen.add(name);
    expect([...chosen].toSorted()).toEqual(
      healthy
        .slice(1)
        .map(({ name }) => name)
        .toSorted(),
    );
  });

  test("without another healthy app rate_limit is asked", async () => {
    apps = [FAILED];
    answersRateLimit = () => true;
    const target = breaker();

    await expect(fail(target)).resolves.toBe("closed");

    expect(asked).toEqual(["rate_limit"]);
    expect(rows).toEqual([]);
  });

  test("a failing app and one healthy app that does not answer cannot show an outage", async () => {
    apps = [appOf(0, { consecutiveFailures: 1 }), appOf(1)];
    answersRateLimit = () => true;
    await expect(fail(breaker())).resolves.toBe("closed");
    expect(asked).toEqual(["app-1", "rate_limit"]);
    expect(rows).toEqual([]);
  });

  test("a token, installation or list request is tested by repeating it", async () => {
    answersRateLimit = () => true;
    apps = [];
    const target = breaker();

    // Not even with fewer than 2 healthy apps does the answer of another request count.
    await expect(fail(target, repositoryList)).resolves.toBe("open");
    expect(newlyAsked()).toEqual(["same", "rate_limit"]);
    await pass(30 * SECOND);
    expect(newlyAsked()).toEqual(["same", "rate_limit"]);
    answers = () => true;
    await pass(30 * SECOND);
    expect(newlyAsked()).toEqual(["same"]);
    expect(admits(target)).toBe(true);
    await expect(fail(target, repositoryList)).resolves.toBe("closed");
  });
});

describe("while it is open", () => {
  test("only sync waits: tests, background reads and the end of a token may leave", async () => {
    const target = breaker();
    await fail(target);
    const purposes: Purpose[] = ["scheduled", "webhook", "manual", "import"];
    expect(purposes.filter((purpose) => admits(target, purpose))).toEqual([]);
    // `reconcile` is the only job that can find the permissions correct again.
    const others: Purpose[] = ["reconcile", "probe", "enrich", "star_history", "revoke"];
    expect(others.filter((purpose) => admits(target, purpose))).toEqual(others);
  });

  test("the test repeats every 30 seconds, and its first answer closes it and starts the tick", async () => {
    const target = breaker();
    await fail(target);
    newlyAsked();

    await pass(30 * SECOND - 1);
    expect(asked).toEqual([]);
    await pass(1);
    // All 5 at once, and then the question whether the outage is partial.
    expect(newlyAsked()).toHaveLength(6);
    expect(onResume).not.toHaveBeenCalled();

    const waiting = Promise.withResolvers<boolean>();
    answers = () => (asked.length === 3 ? true : waiting.promise);
    await pass(30 * SECOND);
    expect(newlyAsked()).toHaveLength(5);
    expect(admits(target)).toBe(true);
    expect(onResume).toHaveBeenCalledTimes(1);
    expect(rows.at(-1)).toEqual(["ended", "outage", at(60 * SECOND)]);

    await pass(60 * SECOND);
    expect(asked).toEqual([]);
  });

  test("the 30 seconds count from the failed test, not from the answer of rate_limit", async () => {
    const limit = Promise.withResolvers<boolean>();
    answersRateLimit = () => limit.promise;
    const target = breaker();
    const result = fail(target);
    await settled();
    expect(admits(target)).toBe(false);
    await expect(result).resolves.toBe("open");
    await pass(10 * SECOND);
    limit.resolve(true);
    await settled();
    newlyAsked();

    await pass(20 * SECOND);
    expect(newlyAsked()).toHaveLength(6);
  });

  test("each repeated test chooses anew", async () => {
    apps = healthyApps(100);
    await fail(breaker());
    const choices = [newlyAsked()];
    for (let round = 0; round < 3; round++) {
      await pass(30 * SECOND);
      choices.push(newlyAsked());
    }
    expect(new Set(choices.map((names) => names.toSorted().join())).size).toBe(4);
  });

  test("the app that failed is asked again too, and an app that is no longer healthy is not", async () => {
    apps = healthyApps(3);
    await fail(breaker());
    newlyAsked();
    await pass(30 * SECOND);
    expect(newlyAsked().toSorted()).toEqual(["app-0", "app-1", "app-2", "rate_limit"]);
    apps = [FAILED, appOf(1), appOf(2, { visibility: "hidden" })];
    await pass(30 * SECOND);
    expect(newlyAsked().toSorted()).toEqual(["app-0", "app-1", "rate_limit"]);
  });

  test.each([
    [0, true],
    [1, true],
    // One of them is the app that failed, so there is only one other (decision H).
    [2, true],
    [3, false],
  ])(
    "with fewer than 2 other healthy apps an answer of rate_limit closes it; with 2 it does not (%i)",
    async (count, isClosed) => {
      apps = healthyApps(count);
      const target = breaker();
      await expect(fail(target)).resolves.toBe("open");
      answersRateLimit = () => true;
      newlyAsked();
      await pass(30 * SECOND);
      expect(admits(target)).toBe(isClosed);
      expect(newlyAsked().filter((name) => name === "rate_limit")).toHaveLength(1);
      expect(rows.at(-1)?.[0]).toBe(isClosed ? "ended" : "becamePartial");
    },
  );

  test("a failure that arrives now starts no test of its own", async () => {
    const target = breaker();
    await fail(target);
    newlyAsked();
    await expect(fail(target, issuesOf(appOf(1)))).resolves.toBe("open");
    expect(asked).toEqual([]);
    expect(rows).toHaveLength(1);
  });

  test("one healthy app that cannot be asked does not keep it open while rate_limit answers", async () => {
    apps = [FAILED];
    const target = breaker();
    await fail(target);
    answers = () => Promise.reject(new Error("no budget"));
    answersRateLimit = () => true;
    await pass(30 * SECOND);
    expect(admits(target)).toBe(true);
    expect(rows.at(-1)).toEqual(["ended", "outage", at(30 * SECOND)]);
  });

  test("one app without an answer is enough to look up the kind, also if others cannot be asked", async () => {
    await fail(breaker());
    answersRateLimit = () => true;
    newlyAsked();
    answers = () => (asked.length === 1 ? false : Promise.reject(new Error("no budget")));
    await pass(30 * SECOND);
    expect(rows.slice(1)).toEqual([["becamePartial"]]);
  });

  test.each(["the apps", "a request"])(
    "database out, GitHub recovers: without %s nobody is asked, and the row stays outage",
    async (missing) => {
      const target = breaker();
      await fail(target);
      answersRateLimit = () => true;
      if (missing === "the apps") readApps = () => Promise.reject(new Error("database"));
      else answers = () => Promise.reject(new Error("database"));
      newlyAsked();
      await pass(30 * SECOND);
      expect(admits(target)).toBe(false);
      expect(asked).not.toContain("rate_limit");
      expect(rows).toHaveLength(1);
      expect(lines.join()).toContain("A test of GitHub could not be made");

      [readApps, answers] = [() => Promise.resolve(apps), () => true];
      await pass(30 * SECOND);
      expect(rows.slice(1)).toEqual([["ended", "outage", at(60 * SECOND)]]);
    },
  );
});

describe("the row of the pause", () => {
  test("the row is outage_partial when rate_limit answers, and never goes back to outage", async () => {
    await fail(breaker());
    await settled();
    expect(rows).toEqual([["started", "outage", at(0)]]);
    answersRateLimit = () => true;
    await pass(30 * SECOND);
    expect(rows.slice(1)).toEqual([["becamePartial"]]);
    answersRateLimit = () => false;
    await pass(30 * SECOND);
    answersRateLimit = () => true;
    await pass(30 * SECOND);
    expect(rows).toHaveLength(2);

    rows = [];
    await fail(breaker());
    await settled();
    expect(rows).toEqual([["started", "outage_partial", at(0)]]);
  });

  test("the row starts at the first failed attempt of the sync that opened it", async () => {
    time = NOW + 45 * SECOND;
    await fail(breaker(), issuesOf(FAILED), NOW + 3 * SECOND);
    await settled();
    expect(rows).toEqual([["started", "outage", at(3 * SECOND)]]);
  });

  test("a failure that opens nothing leaves no row", async () => {
    answers = () => true;
    await fail(breaker());
    await settled();
    expect(asked).toHaveLength(2);
    expect(rows).toEqual([]);
  });

  test("a row that cannot be stored yet is tried again, in order and with the original times", async () => {
    const store = pauses;
    const failure = () => Promise.reject(new Error("database"));
    pauses = { started: vi.fn(failure), becamePartial: vi.fn(failure), ended: vi.fn(failure) };
    const parts = pauses;
    const target = breaker();
    await expect(fail(target)).resolves.toBe("open");
    answersRateLimit = () => true;
    await pass(30 * SECOND);
    answers = () => true;
    await pass(30 * SECOND);

    // The breaker does not wait for it, and only the first write is tried.
    expect(admits(target)).toBe(true);
    expect(onResume).toHaveBeenCalledTimes(1);
    expect(parts.started).toHaveBeenCalled();
    expect(parts.becamePartial).not.toHaveBeenCalled();
    expect(lines.join()).toContain("A pause of the sync is not stored yet");

    Object.assign(parts, store);
    await pass(60 * SECOND);
    expect(rows).toEqual([
      ["started", "outage", at(0)],
      ["becamePartial"],
      ["ended", "outage", at(60 * SECOND)],
    ]);
  });

  test("if the kind of the outage cannot be asked, it counts as full", async () => {
    answersRateLimit = () => Promise.reject(new Error("budget"));
    await fail(breaker());
    await settled();
    expect(rows).toEqual([["started", "outage", at(0)]]);
  });
});

describe("several failures at once", () => {
  test("those of one kind share a test, and the row starts at the earliest", async () => {
    const target = breaker();
    const results = [
      fail(target, issuesOf(FAILED), NOW - SECOND),
      fail(target, issuesOf(appOf(1)), NOW - 5 * SECOND),
      fail(target, issuesOf(appOf(2)), NOW - 2 * SECOND),
    ];
    await expect(Promise.all(results)).resolves.toEqual(["open", "open", "open"]);
    await settled();
    expect(asked).toHaveLength(6);
    expect(rows).toEqual([["started", "outage", at(-5 * SECOND)]]);
  });

  test("a later failure gets a test of its own", async () => {
    answers = () => true;
    const target = breaker();
    await fail(target);
    await fail(target);
    expect(asked).toHaveLength(4);
  });

  test("another kind of request gets a test of its own, and an open breaker decides for both", async () => {
    const query: GithubRequest = {
      operation: "Responses",
      query: "query",
      repository: FAILED,
      purpose: "scheduled",
      schema: z.unknown(),
    };
    const late = Promise.withResolvers<boolean>();
    answers = (_name, request) => ("operation" in request ? late.promise : false);
    const target = breaker();
    const [first, second, third] = [
      fail(target),
      fail(target, query),
      fail(target, repositoryList, NOW - SECOND),
    ];
    await expect(first).resolves.toBe("open");
    await expect(third).resolves.toBe("open");
    late.resolve(true);
    await expect(second).resolves.toBe("open");
    await settled();

    expect(admits(target)).toBe(false);
    expect(rows).toHaveLength(1);
    expect(sleepers).toHaveLength(1);
  });

  test("a pause that came and went during a test leaves it without evidence", async () => {
    const late = Promise.withResolvers<boolean>();
    answers = (_name, request) =>
      request.purpose === "reconcile" ? late.promise : rows.length > 0;
    const target = breaker();
    const slow = fail(target, repositoryList);
    await fail(target);
    await pass(30 * SECOND);
    expect(admits(target)).toBe(true);

    late.resolve(false);
    // The pause ended this sync, so it is no failure either.
    await expect(slow).resolves.toBe("open");
    await settled();
    expect(admits(target)).toBe(true);
    expect(rows).toHaveLength(2);
  });

  test("an app that waits for the test itself is not asked, but counts as healthy", async () => {
    apps = healthyApps(4);
    const reading = Promise.withResolvers<typeof apps>();
    readApps = () => reading.promise;
    const step1 = Promise.withResolvers<boolean>();
    answers = () => step1.promise;
    answersRateLimit = () => true;
    const target = breaker();
    const first = fail(target);
    // Joins before step 1.
    void fail(target, issuesOf(appOf(1)));
    reading.resolve(apps);
    await settled();
    expect(asked.toSorted()).toEqual(["app-2", "app-3"]);
    step1.resolve(false);
    await expect(first).resolves.toBe("open");
    expect(newlyAsked().slice(2)).toEqual(["rate_limit"]);
  });

  test("an app that joins during step 1 is not asked in step 2", async () => {
    apps = healthyApps(6);
    const step1 = Promise.withResolvers<boolean>();
    answers = () => step1.promise;
    const target = breaker();
    const first = fail(target);
    await settled();
    const joined = apps.slice(1).find(({ name }) => !asked.includes(name)) as ProbeApp;
    void fail(target, issuesOf(joined));
    step1.resolve(false);
    await first;
    expect(asked).toHaveLength(5);
    expect(asked).not.toContain(joined.name);
  });

  test("each kind of request sends its own test", async () => {
    answers = () => true;
    const routes = ["", "/issues", "/releases", "/milestones"].map(
      (path) => ({ ...issuesOf(FAILED), route: `GET /repos/{owner}/{repo}${path}` }) as const,
    );
    const operations = ["Responses", "Contributors"].map((operation) => ({
      operation,
      query: "query",
      repository: FAILED,
      purpose: "scheduled" as const,
      schema: z.unknown(),
    }));
    const target = breaker();
    await Promise.all([...routes, ...operations].map((request) => fail(target, request)));

    const kinds = requests.map((sent) => ("route" in sent ? sent.route : sent.operation));
    const expected = [...routes.map(({ route }) => route), "Responses", "Contributors"];
    expect(kinds.toSorted()).toEqual([...expected, ...expected].toSorted());
  });
});

describe("a test that cannot be made", () => {
  /** The sync gets the result that is no failure and no attempt, and the others go on. */
  async function expectNoResult(target: Breaker, result: Promise<unknown>) {
    await expect(result).resolves.toBe("not_tested");
    expect(admits(target)).toBe(true);
    expect(rows).toEqual([]);
    expect(lines.join()).toContain("A test of GitHub could not be made");
  }

  test("ends the sync without a failure, and the breaker stays closed", async () => {
    readApps = () =>
      Promise.reject(Object.assign(new Error("private text"), { code: "ECONNRESET" }));
    const target = breaker();
    await expectNoResult(target, fail(target));
    expect(lines.join()).toContain("ECONNRESET");
    expect(lines.join()).not.toContain("private text");
  });

  test("also while another kind of request has opened the breaker", async () => {
    const reading = Promise.withResolvers<typeof apps>();
    readApps = () => reading.promise;
    const target = breaker();
    const result = fail(target);
    await fail(target, repositoryList);
    reading.reject(new Error("database"));
    await expect(result).resolves.toBe("open");
    expect(admits(target)).toBe(false);
  });

  test("one request with an error does not skip step 2, whose answer decides", async () => {
    answers = () => {
      if (asked.length === 1) throw new Error("no budget");
      return asked.length === 5;
    };
    await expect(fail(breaker())).resolves.toBe("closed");
    expect(asked).toHaveLength(5);
  });

  test("without any answer, one error leaves the test without a result", async () => {
    answers = () => (asked.length === 1 ? Promise.reject(new Error("no budget")) : false);
    const target = breaker();
    await expectNoResult(target, fail(target));
    expect(asked).toHaveLength(5);
  });

  test.each(["apps", "ask"] as const)(
    "a call that never ends reaches a deadline (%s)",
    async (part) => {
      const late = Promise.withResolvers<never>();
      if (part === "apps") readApps = () => late.promise;
      else answers = () => late.promise;
      const target = breaker();
      const result = fail(target);
      let isSettled = false;
      void result.then(() => (isSettled = true));
      // The time limit of a request, and that of a token before it.
      await pass(30 * SECOND);
      expect(isSettled).toBe(false);
      await pass(15 * SECOND);
      await pass(45 * SECOND);
      await expectNoResult(target, result);
      expect(lines.join()).toContain("deadline");
      // So nothing of it leaves later.
      expect(requests.every((request) => request.signal?.aborted)).toBe(true);

      late.reject(new Error("late"));
      await settled();
      expect(admits(target)).toBe(true);
      expect(sleepers).toEqual([]);
    },
  );

  test("a call that never ends does not keep an open breaker open", async () => {
    answersRateLimit = () => new Promise(() => {});
    const target = breaker();
    await fail(target);
    const late = Promise.withResolvers<boolean>();
    answers = () => late.promise;
    await pass(45 * SECOND);
    expect(rows).toEqual([["started", "outage", at(0)]]);

    // The next test has begun, and does not end either.
    await pass(45 * SECOND);
    late.resolve(true);
    await settled();
    expect(admits(target)).toBe(false);
    expect(rows).toHaveLength(1);

    answers = () => true;
    await pass(30 * SECOND);
    expect(admits(target)).toBe(true);
  });
});

describe("the end of a pause", () => {
  test("an error of onResume is logged, and the next pause works", async () => {
    onResume.mockImplementation(() => {
      throw new Error("tick");
    });
    const target = breaker();
    await fail(target);
    answers = () => true;
    await pass(30 * SECOND);
    expect(admits(target)).toBe(true);
    expect(lines.join()).toContain("The tick after a pause did not start");
    answers = () => false;
    await expect(fail(target)).resolves.toBe("open");
  });

  test("a stop of the worker closes it without a test or a tick, and ends the row", async () => {
    const target = breaker();
    await fail(target);
    newlyAsked();
    time += 10 * SECOND;
    await stop();
    expect(admits(target)).toBe(true);
    expect(asked).toEqual([]);
    expect(onResume).not.toHaveBeenCalled();
    expect(rows.at(-1)).toEqual(["ended", "outage", at(10 * SECOND)]);
  });

  test("a wall clock that jumps back does not lengthen the wait", async () => {
    const limit = Promise.withResolvers<boolean>();
    answersRateLimit = () => limit.promise;
    const target = breaker();
    await fail(target);
    time -= 3_600 * SECOND;
    limit.resolve(false);
    await settled();
    answers = () => true;
    await pass(30 * SECOND);
    expect(admits(target)).toBe(true);
  });
});

test("a new process starts closed and tests again", async () => {
  await fail(breaker());
  const target = breaker();
  expect(admits(target)).toBe(true);
  answers = () => true;
  await expect(fail(target)).resolves.toBe("closed");
});
