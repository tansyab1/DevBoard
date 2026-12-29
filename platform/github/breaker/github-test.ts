import type { GithubRequest, Probe, ProbeApp, Repository } from "../gateway";
import { chooseApps, isHealthy, isSameApp } from "./choice";

/** Whether GitHub answers one kind of request. */
export type TestResult =
  | { readonly isAnswered: true }
  | {
      readonly isAnswered: false;
      /** `undefined`: `GET /rate_limit` was not asked. */
      readonly isRateLimitAnswered: boolean | undefined;
    };

export interface TestOptions {
  readonly probe: Probe;
  /** From 0 to below 1. */
  readonly random: () => number;
  /** Gets the error of a request that could not be made, if the test has a result all the same. */
  readonly onProblem: (error: unknown) => void;
}

const FIRST_STEP = 2;
const SECOND_STEP = 3;
const REPEATED_STEP = 5;
/** With fewer, one broken app looks like an outage. */
const ENOUGH_HEALTHY_APPS = 2;

const ANSWERED: TestResult = { isAnswered: true };
const NOT_ANSWERED: TestResult = { isAnswered: false, isRateLimitAnswered: undefined };
const NO_ANSWER = new Error("No answer");

/** Ends at the first answer. Otherwise gives the errors of the requests that could not be made. */
async function askAll(
  requests: readonly Promise<boolean>[],
): Promise<{ readonly isAnswered: boolean; readonly problems: readonly unknown[] }> {
  try {
    await Promise.any(
      requests.map(async (request) => {
        if (!(await request)) throw NO_ANSWER;
      }),
    );
    return { isAnswered: true, problems: [] };
  } catch (error) {
    const reasons: readonly unknown[] = (error as AggregateError).errors;
    return { isAnswered: false, problems: reasons.filter((reason) => reason !== NO_ANSWER) };
  }
}

interface Plan {
  /** How many apps each step asks. */
  readonly steps: readonly number[];
  /** Asked again before each step. */
  readonly isLeftOut: (app: ProbeApp) => boolean;
  readonly isDuringPause: boolean;
}

/**
 * Sends the request to healthy apps, one step after the other, and none twice. Fails if the apps cannot be
 * read, or if nobody answers and not everybody could be asked. During a pause there are two exceptions:
 * - One app that was asked and gave no answer is enough for a failed test (rule 5).
 * - With fewer than 2 healthy apps `GET /rate_limit` decides (rule 4), or one app that cannot be asked
 *   would keep the pause for ever.
 */
async function testApps(
  { probe, random, onProblem }: TestOptions,
  request: GithubRequest,
  { steps, isLeftOut, isDuringPause }: Plan,
): Promise<TestResult> {
  const healthy = (await probe.apps()).filter(isHealthy);
  let unasked = healthy;
  let problems: readonly unknown[] = [];
  let tried = 0;
  for (const count of steps) {
    const candidates = unasked.filter((app) => !isLeftOut(app));
    const chosen = chooseApps(candidates, count, random);
    unasked = unasked.filter((app) => !chosen.includes(app));
    const step = await askAll(chosen.map((app) => probe.ask(request, app)));
    if (step.isAnswered) return ANSWERED;
    tried += chosen.length;
    problems = [...problems, ...step.problems];
  }
  const hasEnough = healthy.length >= ENOUGH_HEALTHY_APPS;
  const hasProblem = problems.length > 0;
  const isNobodyAsked = tried === problems.length;
  if (hasProblem && (!isDuringPause || (hasEnough && isNobodyAsked))) throw problems[0];
  if (!hasEnough && (await probe.askRateLimit())) return ANSWERED;
  if (hasProblem) onProblem(problems[0]);
  if (hasEnough) return NOT_ANSWERED;
  return { isAnswered: false, isRateLimitAnswered: false };
}

const repeatRequest = async (
  { probe }: TestOptions,
  request: GithubRequest,
): Promise<TestResult> => ((await probe.ask(request)) ? ANSWERED : NOT_ANSWERED);

/**
 * The test before a pause (R-032 rules 1, 3 and 10): 2 other healthy apps, and 3 more if neither answers.
 * `waiting` gives the repositories whose own request failed and that wait for this test.
 */
export const testFirst = (
  options: TestOptions,
  request: GithubRequest,
  waiting: () => readonly Repository[],
): Promise<TestResult> =>
  request.repository
    ? testApps(options, request, {
        steps: [FIRST_STEP, SECOND_STEP],
        isLeftOut: (app) => waiting().some((repository) => isSameApp(app, repository)),
        isDuringPause: false,
      })
    : repeatRequest(options, request);

/**
 * The test during a pause (rule 4): 5 of all healthy apps at once. The app that failed is one of them,
 * because it may be the one that works again.
 */
export const testAgain = (options: TestOptions, request: GithubRequest): Promise<TestResult> =>
  request.repository
    ? testApps(options, request, {
        steps: [REPEATED_STEP],
        isLeftOut: () => false,
        isDuringPause: true,
      })
    : repeatRequest(options, request);
