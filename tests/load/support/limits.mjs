/*
 * The limits of a load test, from constitution §3. k6 and Vitest both read this file, so it is JavaScript and
 * imports nothing.
 */

/** 95 of 100 answers must arrive in less time. `tests/unit/budgets.test.ts` compares this with the document. */
export const P95_LIMIT_MS = { read: 300, write: 500 };

/** NR-004: 20 requests per second, and at most 10 at once. */
const PER_SECOND = 20;
const AT_ONCE = 10;
/** The share of requests that may be left out while all ten wait. It is the share that p95 allows to be slow. */
const ALLOWED_DROPS = 0.05;

/**
 * `options.scenarios` of a load test. Each iteration must make exactly one request.
 *
 * @param {string} duration such as "60s"
 */
export const expectedLoad = (duration) => ({
  expected: {
    executor: "constant-arrival-rate",
    rate: PER_SECOND,
    timeUnit: "1s",
    duration,
    preAllocatedVUs: AT_ONCE,
    maxVUs: AT_ONCE,
  },
});

/**
 * `options.thresholds` for the kinds of requests that the test makes. A test tags each measured request with
 * `{ kind: "read" }` or `{ kind: "write" }`. A fast refusal, such as 429, fails the test, and so does a kind
 * without a request, or load that could not be reached.
 *
 * @param {...("read" | "write")} kinds
 * @returns {Record<string, string[]>}
 */
export const limitsFor = (...kinds) => ({
  dropped_iterations: [`rate<${PER_SECOND * ALLOWED_DROPS}`],
  ...Object.fromEntries(
    kinds.flatMap((kind) => [
      [`http_req_duration{kind:${kind}}`, [`p(95)<${P95_LIMIT_MS[kind]}`]],
      [`http_req_failed{kind:${kind}}`, ["rate==0"]],
      [`http_reqs{kind:${kind}}`, ["count>0"]],
    ]),
  ),
});
