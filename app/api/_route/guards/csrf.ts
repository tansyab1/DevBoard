import "server-only";
import { getConfig } from "@/platform/config";
import { csrfRefusalOf } from "@/platform/http/csrf";
import { ProblemError } from "@/platform/http/problem";
import { recordSecurityEvent } from "@/platform/logging/security-events";
import type { Guard, GuardInput } from "../guard";

/** Refuses a change that does not come from our own pages (ADR-0003). `defineRoute()` skips it for reads. */
export const checkCsrf: Guard = (input) =>
  new Promise((resolve) => {
    refuseOtherSites(input);
    resolve();
  });

function refuseOtherSites({ request, requestId }: GuardInput): void {
  const reason = csrfRefusalOf(request.headers, getConfig("web").appUrl);
  if (reason === undefined) return;

  recordSecurityEvent({ action: "csrf_refusal", reason, requestId });
  throw new ProblemError("csrf_rejected");
}
