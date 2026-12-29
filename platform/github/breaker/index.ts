import type { CreateBreaker, GithubRequest, Purpose, Repository, Suspicion } from "../gateway";
import { withDeadline } from "./deadline";
import { testAgain, testFirst, type TestResult } from "./github-test";
import { createWrites } from "./writes";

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
  /** Their repositories. */
  waiting: readonly Repository[];
  readonly result: Promise<"closed" | "open">;
}

const kindOf = (request: GithubRequest): string =>
  "route" in request ? request.route : request.operation;

/**
 * Pauses the sync while GitHub is out, fully or for one kind of request (R-032, ADR-0005). It is closed at
 * the start of a process, and all of its state is in memory. Time, chance and requests come from outside.
 *
 * `test()` never fails. It also gives `open`, although the breaker stays closed, if the test could not be
 * made: then nobody knows whose failure it was, so it counts for no app (rule 2).
 */
export const createBreaker: CreateBreaker = (options) => {
  const { clock, log, onResume, pauses } = options;
  const probe = withDeadline(options.probe, clock);
  const onProblem = (error: unknown) => log.error("A test of GitHub could not be made", {}, error);
  const testOptions = { probe, random: options.random, onProblem };
  const store = createWrites(options);
  /** By kind of request, because an answer to another kind says nothing. */
  const firstTests = new Map<string, FirstTest>();
  let isOpen = false;
  let openings = 0;
  let lastEndedAt = -Infinity;

  /** `undefined`: the test could not be made, for example because the database is out. */
  async function tryTest<T>(test: () => Promise<T>): Promise<T | undefined> {
    try {
      return await test();
    } catch (error) {
      onProblem(error);
      return undefined;
    }
  }

  /** `false`: the worker stops. Never fails, so it can run beside other work. */
  const hasWaited = (ms: number): Promise<boolean> =>
    clock.wait(ms).then(
      () => true,
      () => false,
    );

  /** From the test that opened the breaker to the first answer. */
  async function pause(
    request: GithubRequest,
    startedAt: number,
    failed: readonly Repository[],
    first: TestResult,
  ) {
    let kind: "outage" | "outage_partial" | undefined;
    let result: TestResult | undefined = first;
    while (!result?.isAnswered) {
      // Runs beside the next question, and needs no wall clock, which can jump.
      const pauseEnd = hasWaited(PAUSE_MS);
      // Only a failed test asks for the kind (rule 5). If nobody could be asked, GitHub may work, and a
      // pause that is partial stays partial.
      const isPartial =
        result && (result.isRateLimitAnswered ?? (await tryTest(() => probe.askRateLimit())));
      if (kind === undefined) {
        const startedKind = isPartial ? "outage_partial" : "outage";
        kind = startedKind;
        store(() => pauses.started(startedKind, new Date(startedAt)));
      } else if (isPartial && kind === "outage") {
        kind = "outage_partial";
        store(() => pauses.becamePartial());
      }
      if (!(await pauseEnd)) return close(startedAt);
      result = await tryTest(() => testAgain(testOptions, request, failed));
    }
    close(startedAt);
    log.info("GitHub answers again, and the sync goes on");
    try {
      onResume();
    } catch (error) {
      log.error("The tick after a pause did not start", {}, error);
    }
  }

  function close(startedAt: number): void {
    // The database refuses a row that ends before it starts, as after a jump of the wall clock.
    const endedAt = Math.max(clock.now(), startedAt);
    lastEndedAt = endedAt;
    isOpen = false;
    store(() => pauses.ended("outage", new Date(endedAt)));
  }

  async function runFirst(
    request: GithubRequest,
    getOwn: () => FirstTest,
  ): Promise<"closed" | "open"> {
    const openingsBefore = openings;
    const result = await tryTest(() => testFirst(testOptions, request, () => getOwn().waiting));
    // Another kind of request may have opened it meanwhile. That pause ends this sync too.
    if (!result || isOpen) return "open";
    if (result.isAnswered) return "closed";
    // If that pause is over already, the missing answers are from before its end, and prove nothing now.
    if (openings !== openingsBefore) return "open";
    isOpen = true;
    openings++;
    log.warn("GitHub does not answer, and the sync pauses", { kind: kindOf(request) });
    // Rows do not overlap. An end that is still to come is from before the clock was set back.
    const { failedAt, waiting } = getOwn();
    const hasEndPassed = lastEndedAt <= clock.now();
    const startedAt = hasEndPassed ? Math.max(failedAt, lastEndedAt) : failedAt;
    void pause(request, startedAt, waiting, result);
    return "open";
  }

  function test({ request, failedAt }: Suspicion): Promise<"closed" | "open"> {
    if (isOpen) return Promise.resolve("open");
    const kind = kindOf(request);
    const waiting = request.repository ? [request.repository] : [];
    const running = firstTests.get(kind);
    if (running) {
      running.failedAt = Math.min(running.failedAt, failedAt);
      running.waiting = [...running.waiting, ...waiting];
      return running.result;
    }
    // The signal ends the sync that failed. The tests go on for others, and after it.
    const repeatable = { ...request, signal: undefined };
    const own: FirstTest = {
      failedAt,
      waiting,
      result: runFirst(repeatable, () => own).finally(() => firstTests.delete(kind)),
    };
    firstTests.set(kind, own);
    return own.result;
  }

  return { admit: ({ purpose }) => !isOpen || !IS_PAUSED[purpose], test };
};
