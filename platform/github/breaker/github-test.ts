import type { GithubRequest, Probe } from "../gateway";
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
const MOST_APPS = 5;
/** With fewer, one broken app looks like an outage. */
const ENOUGH_HEALTHY_APPS = 2;

const ANSWERED: TestResult = { isAnswered: true };
const NO_ANSWER = new Error("No answer");

/** True at the first answer. Fails only if there is none and a request could not be made. */
async function isAnyAnswered(requests: readonly Promise<boolean>[]): Promise<boolean> {
  try {
    await Promise.any(
      requests.map(async (request) => {
        if (!(await request)) throw NO_ANSWER;
      }),
    );
    return true;
  } catch (error) {
    const problem = (error as AggregateError).errors.find((reason) => reason !== NO_ANSWER) as
      Error | undefined;
    if (problem) throw problem;
    return false;
  }
}

/**
 * Sends the same kind of request again (R-032 rules 1, 3, 4 and 10). `first`: to 2 other healthy apps, and
 * to 3 more if neither answers. `repeated`: to 5 of all healthy apps at once, because the app that failed
 * may be the one that works again. Fails if the apps cannot be read or a request cannot be made.
 */
export async function testGithub(
  { probe, random }: TestOptions,
  request: GithubRequest,
  kind: "first" | "repeated",
): Promise<TestResult> {
  const { repository } = request;
  if (!repository) {
    return (await probe.ask(request))
      ? ANSWERED
      : { isAnswered: false, isRateLimitAnswered: undefined };
  }

  const healthy = (await probe.apps()).filter(isHealthy);
  const isFirst = kind === "first";
  const candidates = isFirst ? healthy.filter((app) => !isSameApp(app, repository)) : healthy;
  const chosen = chooseApps(candidates, MOST_APPS, random);
  const steps = isFirst ? [chosen.slice(0, FIRST_STEP), chosen.slice(FIRST_STEP)] : [chosen];
  for (const step of steps) {
    if (await isAnyAnswered(step.map((app) => probe.ask(request, app)))) return ANSWERED;
  }

  if (healthy.length >= ENOUGH_HEALTHY_APPS) {
    return { isAnswered: false, isRateLimitAnswered: undefined };
  }
  return (await probe.askRateLimit())
    ? ANSWERED
    : { isAnswered: false, isRateLimitAnswered: false };
}
