import "server-only";
import { type LogFields, type Logger, logger } from "./logger";

/** The endpoint groups of the rate-limit table in architecture §8. */
const RATE_LIMIT_GROUPS = [
  "auth",
  "sync_and_import",
  "purge_and_deletion",
  "deletion_status",
  "other_changes",
  "reads",
  "webhooks",
] as const;
const SIGN_IN_REFUSALS = [
  "other_account",
  "invalid_state",
  "missing_verifier",
  "github_error",
  "github_timeout",
] as const;
const WEBHOOK_REFUSALS = ["missing_signature", "wrong_signature", "too_large"] as const;
const CSRF_REFUSALS = ["cross_site", "missing_headers"] as const;
const SIGN_OUT_SCOPES = ["current", "all"] as const;
const OUTCOMES = ["success", "failed"] as const;

type OneOf<List extends readonly string[]> = List[number];
type Outcome = OneOf<typeof OUTCOMES>;

export type RateLimitGroup = OneOf<typeof RATE_LIMIT_GROUPS>;
export type SignInRefusal = OneOf<typeof SIGN_IN_REFUSALS>;
export type WebhookRefusal = OneOf<typeof WEBHOOK_REFUSALS>;
export type CsrfRefusal = OneOf<typeof CSRF_REFUSALS>;

/**
 * The eight security events of architecture §8 (SR-18).
 *
 * They hold codes and internal IDs only. A refused sign-in says why, and never who: the account's
 * login and ID and the client address are personal data. `requestId` leads to the request log.
 */
export type SecurityEvent = Readonly<
  { requestId: string } & (
    | { action: "sign_in_success" }
    | { action: "sign_in_refusal"; reason: SignInRefusal }
    | { action: "sign_out"; scope: OneOf<typeof SIGN_OUT_SCOPES>; result: Outcome }
    | { action: "webhook_refusal"; reason: WebhookRefusal }
    | { action: "csrf_refusal"; reason: CsrfRefusal }
    | { action: "rate_limit_hit"; group: RateLimitGroup }
    | { action: "purge"; appId: string; result: Outcome }
    | { action: "delete_all"; result: Outcome }
  )
>;

type Recorder = (event: SecurityEvent) => void;

const UUID = /^[\da-f]{8}(?:-[\da-f]{4}){3}-[\da-f]{12}$/i;
const UNKNOWN = "unknown";

/** The types already refuse other values. These checks also hold for a cast or a wrong type. */
const listed = (list: readonly string[], value: string): string =>
  list.includes(value) ? value : UNKNOWN;
const internalId = (value: string): string => (UUID.test(value) ? value : UNKNOWN);

/** Copies known fields only, so an additional field of the event never reaches the log. */
function detailsOf(event: SecurityEvent): LogFields {
  switch (event.action) {
    case "sign_in_success":
      return { actor: "owner", result: "success" };
    case "sign_in_refusal":
      return refusal({ reason: listed(SIGN_IN_REFUSALS, event.reason) });
    case "sign_out":
      return {
        actor: "owner",
        result: listed(OUTCOMES, event.result),
        scope: listed(SIGN_OUT_SCOPES, event.scope),
      };
    case "webhook_refusal":
      return refusal({ reason: listed(WEBHOOK_REFUSALS, event.reason) });
    case "csrf_refusal":
      return refusal({ reason: listed(CSRF_REFUSALS, event.reason) });
    case "rate_limit_hit":
      return refusal({ group: listed(RATE_LIMIT_GROUPS, event.group) });
    case "purge":
      return {
        actor: "owner",
        result: listed(OUTCOMES, event.result),
        appId: internalId(event.appId),
      };
    case "delete_all":
      return { actor: "owner", result: listed(OUTCOMES, event.result) };
    default:
      throw new TypeError("Not a security event");
  }
}

/** Nobody has proven who sent a refused request, also when it came with the owner's cookie. */
const refusal = (details: LogFields): LogFields => ({
  actor: "unverified",
  result: "refused",
  ...details,
});

/** A recorder with its own output, for tests. */
export function createSecurityEventRecorder(output: Pick<Logger, "audit" | "error">): Recorder {
  return (event) => {
    try {
      const details = detailsOf(event);
      output.audit("security event", {
        action: event.action,
        requestId: internalId(event.requestId),
        ...details,
      });
    } catch (error) {
      reportFailure(output, error);
    }
  };
}

function reportFailure(output: Pick<Logger, "error">, error: unknown): void {
  try {
    output.error("a security event was not recorded", {}, error);
  } catch {
    // The log itself is broken. There is no other output, and the request must go on.
  }
}

/** Writes one event to the log of this process, at every `LOG_LEVEL`. Never throws. */
export const recordSecurityEvent: Recorder = createSecurityEventRecorder(logger);
