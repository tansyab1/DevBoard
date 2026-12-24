import "server-only";
import { getConfig } from "@/platform/config";
import { clientKeyFrom } from "@/platform/http/client-ip";
import { ProblemError } from "@/platform/http/problem";
import { createRateLimiter, rateLimitGroupOf } from "@/platform/http/rate-limit";
import { recordSecurityEvent } from "@/platform/logging/security-events";
import type { Guard, GuardInput } from "../guard";

const limiter = createRateLimiter();

/** Refuses a client that has used up the limit of the route's group (architecture §8). */
export const checkRateLimit: Guard = (input) =>
  new Promise((resolve) => {
    countRequest(input);
    resolve();
  });

function countRequest({ request, route, requestId }: GuardInput): void {
  const group = rateLimitGroupOf(route, request.method);
  const client = clientKeyFrom(request.headers, getConfig("web").trustedProxyHops);
  const retryAfterSeconds = limiter.take(group, client);
  if (retryAfterSeconds === undefined) return;

  recordSecurityEvent({ action: "rate_limit_hit", group, requestId });
  throw new ProblemError("rate_limited", { retryAfterSeconds });
}
