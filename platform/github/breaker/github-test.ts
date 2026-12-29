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

/**
 * Sends the request to healthy apps, one step after the other, and none twice. `isLeftOut` is asked again
 * before each step. Fails if there is no answer and the apps could not be read or a request not be made.
 */
async function testApps(
  { probe, random }: TestOptions,
  request: GithubRequest,
  steps: readonly number[],
  isLeftOut: (app: ProbeApp) => boolean,
): Promise<TestResult> {
  const healthy = (await probe.apps()).filter(isHealthy);
  let unasked = healthy;
  let problems: readonly unknown[] = [];
  for (const count of steps) {
    const candidates = unasked.filter((app) => !isLeftOut(app));
    const chosen = chooseApps(candidates, count, random);
    unasked = unasked.filter((app) => !chosen.includes(app));
    const step = await askAll(chosen.map((app) => probe.ask(request, app)));
    if (step.isAnswered) return ANSWERED;
    problems = [...problems, ...step.problems];
  }
  if (problems.length > 0) throw problems[0];
  if (healthy.length >= ENOUGH_HEALTHY_APPS) return NOT_ANSWERED;
  return (await probe.askRateLimit())
    ? ANSWERED
    : { isAnswered: false, isRateLimitAnswered: false };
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
    ? testApps(options, request, [FIRST_STEP, SECOND_STEP], (app) =>
        waiting().some((repository) => isSameApp(app, repository)),
      )
    : repeatRequest(options, request);

/**
 * The test during a pause (rule 4): 5 of all healthy apps at once. The app that failed is one of them,
 * because it may be the one that works again.
 */
export const testAgain = (options: TestOptions, request: GithubRequest): Promise<TestResult> =>
  request.repository
    ? testApps(options, request, [REPEATED_STEP], () => false)
    : repeatRequest(options, request);
