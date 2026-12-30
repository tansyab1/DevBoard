import { NextRequest } from "next/server";
import { describe, expect, test, vi } from "vitest";
import { proxy } from "@/proxy";
import { stubWebSettings, APP_URL as PROXY_APP_URL } from "@/tests/integration/support/web";
import {
  contentSecurityPolicy,
  createNonce,
  isOwnHost,
  securityHeaders,
  setSecurityHeaders,
} from "./security-headers";

const APP_URL = "https://devboard.example";
const NONCE = "bm9uY2U=";

const headersOf = (appUrl: string) => Object.fromEntries(securityHeaders(appUrl, NONCE));

describe("the nonce", () => {
  test("a new nonce for each request", () => {
    const nonces = Array.from({ length: 100 }, createNonce);

    expect(new Set(nonces).size).toBe(100);
    for (const nonce of nonces) {
      expect(nonce).toMatch(/^[A-Za-z\d+/]+={0,2}$/);
      expect(Buffer.from(nonce, "base64")).toHaveLength(16);
    }
  });
});

describe("the policy", () => {
  test("is the one of ADR-0006", () => {
    expect(contentSecurityPolicy(NONCE, APP_URL).split("; ")).toEqual([
      "default-src 'none'",
      `script-src 'self' 'nonce-${NONCE}' 'strict-dynamic'`,
      "style-src 'self' 'unsafe-inline'",
      "img-src 'self' https://avatars.githubusercontent.com",
      "font-src 'self'",
      "connect-src 'self'",
      "manifest-src 'self'",
      "form-action 'self'",
      "base-uri 'none'",
      "object-src 'none'",
      "frame-ancestors 'none'",
      "upgrade-insecure-requests",
    ]);
  });

  test("changes no request to https when the address of the app is http", () => {
    const policy = contentSecurityPolicy(NONCE, "http://localhost:3000");

    expect(policy).not.toContain("upgrade-insecure-requests");
    expect(policy).toMatch(/frame-ancestors 'none'$/);
  });

  test.each([
    ["development", true],
    ["production", false],
    ["test", false],
  ])("a build with NODE_ENV=%s allows eval: %s", (environment, isAllowed) => {
    vi.stubEnv("NODE_ENV", environment);

    expect(contentSecurityPolicy(NONCE, APP_URL).includes(" 'unsafe-eval';")).toBe(isAllowed);
  });
});

describe("the headers", () => {
  test("are the ones of ADR-0006", () => {
    expect(headersOf(APP_URL)).toEqual({
      "Content-Security-Policy": contentSecurityPolicy(NONCE, APP_URL),
      "Permissions-Policy": "camera=(), microphone=(), geolocation=(), payment=(), usb=()",
      "Referrer-Policy": "strict-origin-when-cross-origin",
      "Strict-Transport-Security": "max-age=31536000; includeSubDomains",
      "X-Content-Type-Options": "nosniff",
    });
  });

  test("HSTS except on localhost", () => {
    const HSTS = "Strict-Transport-Security";

    for (const own of ["https://localhost", "https://localhost:43443", "http://localhost:3000"]) {
      expect(headersOf(own)).not.toHaveProperty(HSTS);
    }
    for (const other of [APP_URL, "https://localhost.example", "https://devboard.test:8443"]) {
      expect(headersOf(other)).toHaveProperty(HSTS);
    }
  });

  test("replace the ones that are there, and keep the others", () => {
    const headers = new Headers({ "referrer-policy": "unsafe-url", "retry-after": "3" });

    setSecurityHeaders(headers, APP_URL, NONCE);

    expect(Object.fromEntries(headers)).toEqual({
      ...Object.fromEntries(new Headers(headersOf(APP_URL))),
      "retry-after": "3",
    });
  });
});

describe("the host", () => {
  test.each([
    "devboard.example",
    "devboard.example:443",
    "DEVBOARD.example:443",
    "DevBoard.Example",
  ])("%s is the one of https://devboard.example", (host) => {
    expect(isOwnHost(host, APP_URL)).toBe(true);
  });

  test.each([
    null,
    "",
    " ",
    "evil.test",
    "devboard.example:80",
    "devboard.example:43443",
    "devboard.example:",
    "devboard.example:99999",
    "devboard.example.",
    "devboard.example.evil.test",
    "evil.devboard.example",
    "evil.test@devboard.example",
    "devboard.example, evil.test",
    "devboard.example/x",
    "devboard.example?x",
    "devboard.example#x",
    "devboard%2Eexample",
    "[::1",
  ])("%j is not", (host) => {
    expect(isOwnHost(host, APP_URL)).toBe(false);
  });

  test.each([
    ["localhost:43443", "https://localhost:43443", true],
    ["localhost", "https://localhost:43443", false],
    ["localhost:80", "http://localhost", true],
    ["localhost:443", "http://localhost", false],
    ["[::1]:3000", "http://[::1]:3000", true],
    ["[0:0::1]:3000", "http://[::1]:3000", true],
    ["127.0.0.1:3000", "http://[::1]:3000", false],
  ])("%s for %s: %s", (host, appUrl, isOwn) => {
    expect(isOwnHost(host, appUrl)).toBe(isOwn);
  });
});

/** `proxy.ts` itself, without Next.js around it. tests/integration/host-check.test.ts has the whole. */
describe("proxy.ts", () => {
  const OWN = new URL(PROXY_APP_URL).host;
  const ask = (path: string, headers: Record<string, string>) => {
    stubWebSettings();
    return proxy(new NextRequest(new URL(path, "http://127.0.0.1:3000"), { headers }));
  };
  const nonceOf = (headers: Headers) =>
    /'nonce-([^']+)'/.exec(headers.get("content-security-policy") ?? "")?.[1];
  /** How `NextResponse.next()` tells Next.js which header the page gets. */
  const passedOn = (headers: Headers, name: string) =>
    headers.get(`x-middleware-request-${name}`) ?? undefined;

  test.each(["/apps/octo-labs/%", "/apps/%E0%A4%A/x?a=1", "/api/v1/apps/%zz"])(
    "%s, which nobody can decode, is not found",
    (path) => {
      const { status, headers } = ask(path, { host: OWN });
      expect(status).toBe(404);
      expect(nonceOf(headers)).toBeDefined();
      expect(headers.get("cache-control")).toBe("private, no-store");
    },
  );

  test("an address that can be decoded goes on", () => {
    expect(ask("/apps/octo-labs/%25%E2%84%AA", { host: OWN }).status).toBe(200);
  });

  test("lets a request to the own host through, with a new nonce and every header", () => {
    const answers = [ask("/", { host: OWN }), ask("/", { host: OWN })];

    const nonces = answers.map(({ headers }) => nonceOf(headers));
    expect(new Set(nonces).size).toBe(2);
    for (const [index, { headers, status }] of answers.entries()) {
      expect(status).toBe(200);
      expect(headers.get("x-middleware-next")).toBe("1");
      for (const [name, value] of securityHeaders(PROXY_APP_URL, nonces[index] ?? "")) {
        expect(headers.get(name)).toBe(value);
      }
    }
  });

  test("the page gets the nonce of the policy, and never one of the client", () => {
    const attack = "script-src 'nonce-attacker'";
    const { headers } = ask("/", {
      host: OWN,
      cookie: "a=1",
      "x-nonce": "attacker",
      "content-security-policy": attack,
      "content-security-policy-report-only": attack,
    });

    expect(passedOn(headers, "x-nonce")).toBe(nonceOf(headers));
    expect(passedOn(headers, "content-security-policy")).toBe(
      headers.get("content-security-policy"),
    );
    expect(passedOn(headers, "cookie")).toBe("a=1");
    expect(JSON.stringify([...headers])).not.toContain("attacker");
  });

  test.each(["/", "/healthz/", "/healthzz", "/x/healthz", "/readyz/x", "/HEALTHZ"])(
    "refuses %s for a foreign host, with every header and no content",
    async (path) => {
      const answer = ask(path, { host: "evil.test", "x-forwarded-host": OWN });

      expect(answer.status).toBe(421);
      expect(await answer.text()).toBe("");
      expect(answer.headers.has("x-middleware-next")).toBe(false);
      for (const [name] of securityHeaders(PROXY_APP_URL, NONCE)) {
        expect(answer.headers.has(name)).toBe(true);
      }
    },
  );

  test.each(["/_global-error", "/_global-error?x=1", "/_global-error/"])(
    "answers 404 to %s, which Next.js made at build time for everybody to store",
    async (path) => {
      const answer = ask(path, { host: OWN });

      expect(answer.status).toBe(404);
      expect(await answer.text()).toBe("");
      expect(answer.headers.get("cache-control")).toBe("private, no-store");
      expect(nonceOf(answer.headers)).toBeTruthy();
      expect(ask(path, { host: "evil.test" }).status).toBe(421);
    },
  );

  test.each(["/healthz", "/readyz", "/healthz?x=1"])("lets %s through for every host", (path) => {
    expect(ask(path, { host: "10.0.0.7:3000" }).status).toBe(200);
  });
});
