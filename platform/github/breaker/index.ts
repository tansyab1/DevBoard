import type { CreateBreaker, GithubRequest, Purpose, Suspicion } from "../gateway";
import { testGithub, type TestResult } from "./github-test";

const PAUSE_MS = 30_000;

/** An open breaker pauses the sync, and nothing else (R-032 rules 2 and 11). */
const IS_PAUSED: Readonly<Record<Purpose, boolean>> = {
  scheduled: true,
  webhook: true,
  manual: true,
  import: true,
  reconcile: true,
  enrich: false,
  star_history: false,
  probe: false,
  revoke: false,
};

interface FirstTest {
  /** The earliest of all failures that wait for this test. */
  failedAt: number;
  readonly result: Promise<"closed" | "open">;
}

const kindOf = (request: GithubRequest): string =>
  "route" in request ? request.route : request.operation;

/**
 * Pauses the sync while GitHub is out, fully or for one kind of request (R-032, ADR-0005). It is closed at
 * the start of a process, and all of its state is in memory. Time, chance and requests come from outside.
 */
export const createBreaker: CreateBreaker = (options) => {
  const { clock, log, onResume, pauses, probe } = options;
  let isOpen = false;
  /** By kind of request, because an answer to another kind says nothing. */
  const firstTests = new Map<string, FirstTest>();
  let stored = Promise.resolve();

  /** Keeps the order. The breaker does not wait for the database, which may be out too. */
  function store(write: () => Promise<void>): void {
    stored = stored.then(write).catch((error: unknown) => {
      log.error("A pause of the sync was not stored", {}, error);
    });
  }

  /** The fallback stands for a test that could not be made, for example because the database is out. */
  async function orElse<T>(work: Promise<T>, fallback: T): Promise<T> {
    try {
      return await work;
    } catch (error) {
      log.error("A test of GitHub could not be made", {}, error);
      return fallback;
    }
  }

  /** From the test that opened the breaker to the first answer. */
  async function pause(request: GithubRequest, failedAt: number, first: TestResult): Promise<void> {
    let kind: "outage" | "outage_partial" | undefined;
    let result = first;
    while (!result.isAnswered) {
      const nextTestAt = clock.now() + PAUSE_MS;
      const isPartial = result.isRateLimitAnswered ?? (await orElse(probe.askRateLimit(), false));
      if (kind === undefined) {
        const startedKind = isPartial ? "outage_partial" : "outage";
        kind = startedKind;
        store(() => pauses.started(startedKind, new Date(failedAt)));
      } else if (isPartial && kind === "outage") {
        kind = "outage_partial";
        store(() => pauses.becamePartial());
      }
      await clock.wait(Math.max(0, nextTestAt - clock.now()));
      // A test that could not be made says nothing about GitHub, so it does not make the pause partial.
      result = await orElse(testGithub(options, request, "repeated"), {
        isAnswered: false,
        isRateLimitAnswered: false,
      });
    }
    const endedAt = new Date(clock.now());
    isOpen = false;
    store(() => pauses.ended("outage", endedAt));
    log.info("GitHub answers again, and the sync goes on");
    onResume();
  }

  async function testFirst(request: GithubRequest, failedAt: () => number) {
    const result = await testGithub(options, request, "first");
    // Another kind of request may have opened it meanwhile. That pause ends this sync too.
    if (!isOpen && !result.isAnswered) {
      isOpen = true;
      log.warn("GitHub does not answer, and the sync pauses", { kind: kindOf(request) });
      void pause(request, failedAt(), result);
    }
    return isOpen ? "open" : "closed";
  }

  function test({ request, failedAt }: Suspicion): Promise<"closed" | "open"> {
    if (isOpen) return Promise.resolve("open");
    const kind = kindOf(request);
    const running = firstTests.get(kind);
    if (running) {
      running.failedAt = Math.min(running.failedAt, failedAt);
      return running.result;
    }
    // The signal ends the sync that failed. The tests go on for others, and after it.
    const repeatable = { ...request, signal: undefined };
    const own: FirstTest = {
      failedAt,
      result: testFirst(repeatable, () => own.failedAt).finally(() => firstTests.delete(kind)),
    };
    firstTests.set(kind, own);
    return own.result;
  }

  return { admit: ({ purpose }) => !isOpen || !IS_PAUSED[purpose], test };
};
