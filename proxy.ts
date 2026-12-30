import { NextResponse, type NextRequest } from "next/server";
import { getConfig } from "@/platform/config";
import {
  contentSecurityPolicy,
  createNonce,
  isOwnHost,
  setSecurityHeaders,
} from "@/platform/http/security-headers";

/** Health checks of containers call them by the address of the machine. They hold no data. */
const EXEMPT_FROM_HOST_CHECK: ReadonlySet<string> = new Set(["/healthz", "/readyz"]);

/**
 * The page for a failed root layout. Next.js makes it at build time, and lets every cache store it for a
 * year when somebody opens its address. An error shows it without this address.
 */
const BUILT_ERROR_PAGE = /^\/_global-error\/?$/;

/**
 * Refuses a foreign `Host`, and gives every answer the security headers with a new nonce. It is no
 * authorisation: some requests do not come here, so every page and route checks the owner itself.
 */
export function proxy(request: NextRequest): NextResponse {
  const { appUrl } = getConfig("web");
  const nonce = createNonce();

  const { pathname } = request.nextUrl;
  const isAllowed =
    isOwnHost(request.headers.get("host"), appUrl) || EXEMPT_FROM_HOST_CHECK.has(pathname);
  if (!isAllowed) return refuse(421, appUrl, nonce);
  if (BUILT_ERROR_PAGE.test(pathname) || !isDecodable(pathname)) return refuse(404, appUrl, nonce);

  // Next.js reads the nonce for its scripts from the policy of the request, and the root layout reads
  // `x-nonce`. Both are always replaced, or the client would choose the nonce.
  const headers = new Headers(request.headers);
  headers.delete("content-security-policy-report-only");
  headers.set("x-nonce", nonce);
  headers.set("content-security-policy", contentSecurityPolicy(nonce, appUrl));
  const response = NextResponse.next({ request: { headers } });
  setSecurityHeaders(response.headers, appUrl, nonce);
  return response;
}

/** Next.js answers 500 to a path like `/apps/x/%`, because it cannot read the parameters of the page. */
function isDecodable(pathname: string): boolean {
  try {
    decodeURIComponent(pathname);
    return true;
  } catch {
    return false;
  }
}

function refuse(status: 404 | 421, appUrl: string, nonce: string): NextResponse {
  const headers = { "Cache-Control": "private, no-store" };
  const refusal = new NextResponse(null, { status, headers });
  setSecurityHeaders(refusal.headers, appUrl, nonce);
  return refusal;
}

/**
 * Everything but a signed delivery. Next.js holds the body of each request that comes here in memory, so
 * the limits of the route kit for a webhook would come too late. The kit gives such a delivery the same
 * check and headers. Without a signature the request comes here. Next.js needs this as a fixed text.
 */
export const config = {
  matcher: [
    "/((?!api/webhooks/github$).*)",
    {
      source: "/api/webhooks/github",
      missing: [{ type: "header", key: "x-hub-signature-256" }],
    },
  ],
};
