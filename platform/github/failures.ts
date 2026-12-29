import { GatewayError, type GatewayErrorCode } from "./contract";

interface FailureRule {
  /** A code, or the status of a `5xx`. */
  readonly failure: GatewayErrorCode | number;
  readonly isRetried: boolean;
}

/**
 * The failures that can be an outage of GitHub (R-032), and which of them are retried (NR-005). The first
 * row that fits decides. Every other failure is an answer of GitHub, and is never retried.
 */
const OUTAGE_FAILURES: readonly FailureRule[] = [
  { failure: "network", isRetried: true },
  { failure: 502, isRetried: true },
  { failure: 503, isRetried: true },
  { failure: 504, isRetried: true },
  { failure: "server_error", isRetried: false },
  { failure: "timeout", isRetried: false },
];

export const ruleOf = (error: unknown): FailureRule | undefined =>
  error instanceof GatewayError
    ? OUTAGE_FAILURES.find(({ failure }) => failure === error.code || failure === error.status)
    : undefined;

/** Whether a failure can be an outage: a network error, a timeout or a `5xx` (R-032). */
export const isOutageFailure = (error: unknown): boolean => ruleOf(error) !== undefined;
