import "server-only";

// The one place for the `Host` check and the security headers (ADR-0006). `proxy.ts` uses it for every
// request that it sees, and `defineRoute()` for signed deliveries, which pass by `proxy.ts`.

const NONCE_BYTES = 16;
const AVATARS = "https://avatars.githubusercontent.com";

const FIXED_HEADERS = [
  ["X-Content-Type-Options", "nosniff"],
  ["Referrer-Policy", "strict-origin-when-cross-origin"],
  ["Permissions-Policy", "camera=(), microphone=(), geolocation=(), payment=(), usb=()"],
] as const;
/** Without `preload`, which would hold for the whole domain of the operator. */
const HSTS = ["Strict-Transport-Security", "max-age=31536000; includeSubDomains"] as const;

/** 128 random bits. Each answer needs its own. */
export const createNonce = (): string =>
  Buffer.from(crypto.getRandomValues(new Uint8Array(NONCE_BYTES))).toString("base64");

/** The policy of ADR-0006. `appUrl` is the checked `APP_URL`. */
export function contentSecurityPolicy(nonce: string, appUrl: string): string {
  // Next.js replaces the variable at build time. React needs `eval()` in a development build only.
  // eslint-disable-next-line devboard/no-process-env -- ADR-0006 names NODE_ENV, the kind of the build
  const isDevelopmentBuild = process.env.NODE_ENV === "development";
  return [
    "default-src 'none'",
    `script-src 'self' 'nonce-${nonce}' 'strict-dynamic'${isDevelopmentBuild ? " 'unsafe-eval'" : ""}`,
    // A nonce here would turn `'unsafe-inline'` off, which the overlays and the toasts need.
    "style-src 'self' 'unsafe-inline'",
    `img-src 'self' ${AVATARS}`,
    "font-src 'self'",
    "connect-src 'self'",
    "manifest-src 'self'",
    "form-action 'self'",
    "base-uri 'none'",
    "object-src 'none'",
    "frame-ancestors 'none'",
    ...(new URL(appUrl).protocol === "https:" ? ["upgrade-insecure-requests"] : []),
  ].join("; ");
}

/** Every security header with its value. */
export function securityHeaders(
  appUrl: string,
  nonce: string,
): readonly (readonly [name: string, value: string])[] {
  // On localhost it would force https on every other project of the machine.
  const isLocalhost = new URL(appUrl).hostname === "localhost";
  return [
    ["Content-Security-Policy", contentSecurityPolicy(nonce, appUrl)],
    ...FIXED_HEADERS,
    ...(isLocalhost ? [] : [HSTS]),
  ];
}

/** Puts every security header into the headers of an answer. */
export function setSecurityHeaders(headers: Headers, appUrl: string, nonce: string): void {
  for (const [name, value] of securityHeaders(appUrl, nonce)) headers.set(name, value);
}

/** A name, an IPv4 address or an IPv6 address in brackets, and a port. `new URL()` accepts much more. */
const PLAIN_HOST = /^(?:[a-z\d.-]+|\[[\da-f:.]+\])(?::\d{1,5})?$/i;

/**
 * Whether a `Host` header names the host of `APP_URL`. Letter case and the default port do not count.
 * Only the header itself is of use: Next.js fills `request.url` and `X-Forwarded-Host` from other sources.
 */
export function isOwnHost(host: string | null, appUrl: string): boolean {
  if (host === null || !PLAIN_HOST.test(host)) return false;
  const own = new URL(appUrl);
  return URL.parse(`${own.protocol}//${host}`)?.host === own.host;
}
