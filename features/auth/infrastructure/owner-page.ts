import "server-only";
import { headers } from "next/headers";
import { redirect } from "next/navigation";
import { getConfig } from "@/platform/config";
import { clientKeyFrom } from "@/platform/http/client-ip";
import { isForeignSubrequest } from "@/platform/http/navigation";
import { ProblemError } from "@/platform/http/problem";
import { createRateLimiter } from "@/platform/http/rate-limit";
import { requestIdFrom } from "@/platform/logging";
import { recordSecurityEvent } from "@/platform/logging/security-events";
import { requireOwner } from "../application/require-owner";
import { webOwnerCheck } from "./owner-check";

const SIGN_IN = "/sign-in";
/** The one part of an error of the server that `app/error.tsx` gets, so it can say what happened. */
const LIMIT_DIGEST = "RATE_LIMITED";

const limiter = createRateLimiter();
/**
 * One check for each request, whatever asks for it. Next.js gives a request one object of headers. The
 * `cache()` of React is not enough: after a redirect, Next.js renders the metadata again without it.
 */
const checks = new WeakMap<Headers, Promise<void>>();

/**
 * `requireOwner()` for pages: without a session the page goes to S0. Every page and layout for the owner
 * starts with `await requireOwnerPage()`, and so does its `generateMetadata()`. A layout alone protects
 * nothing, because Next.js does not run it again when only the page changes.
 *
 * It counts the request before it asks the database, with the limit for reads (architecture §8). A page
 * cannot answer 429 in Next.js, so a client at the limit gets the error page.
 */
export async function requireOwnerPage(): Promise<void> {
  const requestHeaders = await headers();
  const check = checks.get(requestHeaders) ?? checkRequest(requestHeaders);
  checks.set(requestHeaders, check);
  await check;
}

async function checkRequest(requestHeaders: Headers): Promise<void> {
  // An image or a frame on another site. It has no session, and must not use up the limit of the owner.
  if (isForeignSubrequest(requestHeaders)) redirect(SIGN_IN);
  countRequest(requestHeaders);
  try {
    await requireOwner(requestHeaders.get("cookie"), webOwnerCheck());
  } catch (error) {
    if (error instanceof ProblemError && error.code === "unauthenticated") redirect(SIGN_IN);
    throw error;
  }
}

function countRequest(requestHeaders: Headers): void {
  const client = clientKeyFrom(requestHeaders, getConfig("web").trustedProxyHops);
  const retryAfterSeconds = limiter.take("pages", client);
  if (retryAfterSeconds === undefined) return;

  const requestId = requestIdFrom(requestHeaders.get("x-request-id"));
  recordSecurityEvent({ action: "rate_limit_hit", group: "reads", requestId });
  const problem = new ProblemError("rate_limited", { retryAfterSeconds });
  throw Object.assign(problem, { digest: LIMIT_DIGEST });
}
