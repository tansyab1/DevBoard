import { execFileSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import {
  createServer,
  type IncomingMessage,
  type RequestListener,
  type Server,
  type ServerResponse,
} from "node:http";
import { createServer as createSecureServer } from "node:https";
import {
  createServer as createSocketServer,
  type AddressInfo,
  type Server as NetServer,
} from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { inspect } from "node:util";
import { gzipSync } from "node:zlib";
import { afterEach, describe, expect, test, vi } from "vitest";
import { readConfig } from "@/platform/config";
import { createLogger } from "@/platform/logging";
import {
  createOutboundFetch,
  MAX_RESPONSE_BYTES,
  OutboundError,
  type OutboundConfig,
} from "./outbound";

const PRODUCTION: OutboundConfig = {
  environment: "production",
  githubApiUrl: "https://api.github.com",
  githubWebUrl: "https://github.com",
  npmRegistryUrl: "https://registry.npmjs.org",
  pypiUrl: "https://pypi.org",
};
const API = "https://api.github.com";
/** Part of everything that must never reach an error or a log. */
const MARKER = "marker-value";

const cleanups: (() => unknown)[] = [];
afterEach(async () => {
  vi.useRealTimers();
  for (const cleanup of cleanups.splice(0).reverse()) await cleanup();
});

const portOf = (server: NetServer) => (server.address() as AddressInfo).port;

async function listen<S extends NetServer>(server: S): Promise<S> {
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  return server;
}

/** A server on this machine that keeps what it was asked. */
async function serve(handler: RequestListener) {
  const requests: IncomingMessage[] = [];
  const server: Server = createServer((request, response) => {
    requests.push(request);
    handler(request, response);
  });
  await listen(server);
  cleanups.push(() => {
    server.closeAllConnections();
    server.close();
  });
  return { origin: `http://127.0.0.1:${portOf(server)}`, requests };
}

/** The configuration of a test. A service that is not named keeps its real address. */
const testConfig = (urls: Partial<OutboundConfig>): OutboundConfig => ({
  ...PRODUCTION,
  environment: "test",
  ...urls,
});

/** Answers every request without a network, and keeps the requests. */
function stubNetwork(answer: () => Response = () => new Response("ok")) {
  const network = vi.fn<(request: Request) => Promise<Response>>(() => Promise.resolve(answer()));
  vi.stubGlobal("fetch", network);
  const sent = () => network.mock.calls.map(([request]) => request);
  return { network, sent };
}

async function failureOf(call: Promise<unknown>): Promise<OutboundError> {
  const error: unknown = await call.then(
    () => undefined,
    (reason: unknown) => reason,
  );
  if (error instanceof OutboundError) return error;
  throw new Error("The call did not end with an OutboundError", { cause: error });
}

const redirectTo =
  (location: string, status = 301) =>
  (_: IncomingMessage, response: ServerResponse) => {
    response.writeHead(status, { location }).end("moved");
  };

describe("the allow-list", () => {
  // NR-012 "The fetch wrapper"
  test.each([
    ["https://api.github.com/repos/a/b", "allowed"],
    ["https://github.com/login/oauth/access_token", "allowed"],
    ["https://github.com/a/b", "refused"],
    ["https://api.github.com.evil.test/", "refused"],
    ["http://api.github.com/", "refused"],
    ["https://169.254.169.254/", "refused"],
  ])("in production a request to %s is %s", async (url, result) => {
    const { sent } = stubNetwork();
    const call = createOutboundFetch(PRODUCTION)(url);

    if (result === "allowed") {
      expect((await call).status).toBe(200);
      expect(sent().map((request) => request.url)).toEqual([url]);
    } else {
      expect((await failureOf(call)).code).toBe("not_allowed");
      expect(sent()).toEqual([]);
    }
  });

  test.each([
    ["the npm registry", "https://registry.npmjs.org/react/latest"],
    ["PyPI", "https://pypi.org/pypi/requests/json"],
    ["a URL object", new URL("https://api.github.com/user")],
    ["the default port", "https://api.github.com:443/user"],
    ["upper case, which the parser makes lower", "HTTPS://API.GitHub.COM/user"],
    ["full-width letters, which the parser makes ASCII", "https://ａｐｉ.github.com/user"],
  ])("allows %s", async (_, url) => {
    const { sent } = stubNetwork();

    await createOutboundFetch(PRODUCTION)(url);

    // What is sent is the address that was checked, in its parsed form.
    expect(sent().map((request) => request.url)).toEqual([new URL(url).href]);
  });

  test.each([
    ["a user name", "https://user@api.github.com/"],
    ["a password", "https://:password@api.github.com/"],
    ["an allowed host as the user name", "https://api.github.com@evil.test/"],
    ["an allowed host and port as credentials", "https://api.github.com:443@evil.test/"],
    ["a trailing dot", "https://api.github.com./"],
    ["another port", "https://api.github.com:8443/"],
    ["the port of http", "https://api.github.com:80/"],
    ["http on the port of https", "http://api.github.com:443/"],
    ["another scheme", "ftp://api.github.com/"],
    ["a data address", "data:text/plain,api.github.com"],
    ["a file", "file:///etc/passwd"],
    ["a host that ends like an allowed one", "https://evil-api.github.com/"],
    ["a host with an allowed one as its end", "https://evilgithub.com/login/oauth/access_token"],
    ["a subdomain of an allowed host", "https://x.api.github.com/"],
    ["a sibling of an allowed host", "https://uploads.github.com/"],
    [
      "a host that starts like an allowed one",
      "https://github.com.evil.test/login/oauth/access_token",
    ],
    ["a Cyrillic letter", "https://api.gіthub.com/"],
    ["punycode", "https://api.xn--gthub-n4a.com/"],
    ["a backslash before the at sign", "https://evil.test\\@api.github.com/"],
    ["a backslash behind the host", "https://api.github.com\\@evil.test/"],
    ["backslashes for slashes", "https:\\\\api.github.com\\user"],
    ["a line break in the host", "https://api.git\nhub.com/"],
    ["a tab in the path", "https://api.github.com/re\tpos"],
    ["a NUL at the end", "https://api.github.com/\0"],
    ["loopback", "https://127.0.0.1/"],
    ["loopback as one number", "https://2130706433/"],
    ["loopback in hexadecimal", "https://0x7f000001/"],
    ["loopback in octal", "https://0177.0.0.1/"],
    ["loopback in the short form", "https://127.1/"],
    ["loopback in IPv6", "https://[::1]/"],
    ["the metadata address in IPv6", "https://[::ffff:169.254.169.254]/"],
    ["the metadata address as one number", "https://2852039166/"],
    ["an address of GitHub as a number", "https://140.82.121.6/"],
    ["localhost", "https://localhost/"],
    // Its origin is the one of the address inside.
    ["a blob address with an allowed host", "blob:https://api.github.com/x"],
    ["a relative address", "/repos/a/b"],
    ["an address without a scheme", "//api.github.com/"],
    ["no address", ""],
  ])("refuses %s", async (_, url) => {
    const { network } = stubNetwork();

    expect((await failureOf(createOutboundFetch(PRODUCTION)(url))).code).toBe("not_allowed");
    expect(network).not.toHaveBeenCalled();
  });

  test.each([
    "https://github.com/",
    "https://github.com/login/oauth/authorize",
    "https://github.com/login/oauth/access_token/",
    "https://github.com/login/oauth/access_token/../../../a/b",
    "https://github.com/login/oauth/access_token%2f..",
    "https://github.com//login/oauth/access_token",
    "https://github.com/LOGIN/oauth/access_token",
  ])("allows only the token exchange on github.com, not %s", async (url) => {
    stubNetwork();
    expect((await failureOf(createOutboundFetch(PRODUCTION)(url))).code).toBe("not_allowed");
  });

  test("refuses a Request, whose own settings nobody has checked", async () => {
    const { network } = stubNetwork();
    const request = new Request(API) as unknown as URL;

    expect((await failureOf(createOutboundFetch(PRODUCTION)(request))).code).toBe("not_allowed");
    expect(network).not.toHaveBeenCalled();
  });

  test("allows no registry to a process that has none in its configuration", async () => {
    stubNetwork();
    const { environment, githubApiUrl, githubWebUrl } = PRODUCTION;
    const outbound = createOutboundFetch({ environment, githubApiUrl, githubWebUrl });

    expect((await outbound(API)).status).toBe(200);
    expect((await failureOf(outbound("https://pypi.org/"))).code).toBe("not_allowed");
  });
});

describe("the overrides", () => {
  const env = (changes: Record<string, string>) => ({
    APP_URL: "https://devboard.example.com",
    APP_ENCRYPTION_KEY: Buffer.alloc(32, 7).toString("base64"),
    ...changes,
  });

  test("the checked configuration of production is accepted", async () => {
    stubNetwork();
    const outbound = createOutboundFetch(readConfig("github-setup", env({})));
    expect((await outbound(API)).status).toBe(200);
  });

  test("a checked override replaces the real host", async () => {
    const { origin, requests } = await serve((_, response) => response.end("fake"));
    const outbound = createOutboundFetch(
      readConfig(
        "github-setup",
        env({ DEVBOARD_ENV: "test", APP_URL: "http://localhost:3000", GITHUB_API_URL: origin }),
      ),
    );

    expect(await (await outbound(`${origin}/user`)).text()).toBe("fake");
    expect(requests).toHaveLength(1);
    expect((await failureOf(outbound(API))).code).toBe("not_allowed");
    // The other ports of this machine stay closed.
    expect((await failureOf(outbound("http://127.0.0.1:1/"))).code).toBe("not_allowed");
  });

  test.each(["githubApiUrl", "githubWebUrl", "npmRegistryUrl", "pypiUrl"] as const)(
    "%s cannot be replaced in production, also not past the configuration",
    (field) => {
      const config = { ...PRODUCTION, [field]: `http://${MARKER}.test` };

      expect(() => createOutboundFetch(config)).toThrow(field);
      expect(() => createOutboundFetch(config)).not.toThrow(MARKER);
      expect(() => createOutboundFetch({ ...config, environment: "test" })).not.toThrow();
    },
  );
});

describe("redirects", () => {
  // NR-012 "Redirects"
  test.each([301, 302, 303, 307, 308])("follows a %i within the GitHub API", async (status) => {
    const { origin, requests } = await serve((request, response) => {
      if (request.url === "/repos/a/old")
        redirectTo("/repositories/1?x=1", status)(request, response);
      else response.end("new");
    });

    const response = await createOutboundFetch(testConfig({ githubApiUrl: origin }))(
      `${origin}/repos/a/old`,
      { headers: { authorization: `Bearer ${MARKER}` } },
    );

    expect(await response.text()).toBe("new");
    expect(response.url).toBe(`${origin}/repositories/1?x=1`);
    expect(requests.map(({ url }) => url)).toEqual(["/repos/a/old", "/repositories/1?x=1"]);
    expect(requests[1]?.headers.authorization).toBe(`Bearer ${MARKER}`);
  });

  test("a redirect to another host is refused", async () => {
    const other = await serve((_, response) => response.end());
    const api = await serve(redirectTo(`${other.origin}/${MARKER}`));

    const error = await failureOf(
      createOutboundFetch(testConfig({ githubApiUrl: api.origin }))(api.origin, {
        headers: { authorization: `Bearer ${MARKER}` },
      }),
    );

    expect(error).toMatchObject({ code: "redirect_refused", host: new URL(api.origin).host });
    expect(other.requests).toEqual([]);
  });

  test("a redirect from the API to another allowed host is refused", async () => {
    const web = await serve((_, response) => response.end());
    const api = await serve(redirectTo(`${web.origin}/login/oauth/access_token`));
    const config = testConfig({ githubApiUrl: api.origin, githubWebUrl: web.origin });

    expect((await failureOf(createOutboundFetch(config)(api.origin))).code).toBe(
      "redirect_refused",
    );
    expect(web.requests).toEqual([]);
  });

  test.each(["githubWebUrl", "npmRegistryUrl", "pypiUrl"] as const)(
    "a redirect from %s is refused, also to itself and to the API",
    async (field) => {
      const api = await serve((_, response) => response.end());
      for (const location of ["/login/oauth/access_token", api.origin]) {
        const { origin, requests } = await serve(redirectTo(location));
        const outbound = createOutboundFetch(
          testConfig({ githubApiUrl: api.origin, [field]: origin }),
        );
        const error = await failureOf(outbound(`${origin}/login/oauth/access_token`));
        expect(error.code).toBe("redirect_refused");
        expect(requests).toHaveLength(1);
      }
      expect(api.requests).toEqual([]);
    },
  );

  test.each([
    "http://api.github.com/",
    "https://user@api.github.com/",
    "https://[",
    "blob:https://api.github.com/x",
  ])("a redirect from the API to %s is refused", async (location) => {
    const { network } = stubNetwork(
      () => new Response(null, { status: 302, headers: { location } }),
    );
    const error = await failureOf(createOutboundFetch(PRODUCTION)(API));
    expect(error).toMatchObject({ code: "redirect_refused", host: "api.github.com" });
    expect(network).toHaveBeenCalledTimes(1);
  });

  test("a redirect of a change is refused, so that nothing is sent twice", async () => {
    const { origin, requests } = await serve(redirectTo("/other", 307));
    const outbound = createOutboundFetch(testConfig({ githubApiUrl: origin }));

    const error = await failureOf(outbound(origin, { method: "POST", body: "{}" }));

    expect(error.code).toBe("redirect_refused");
    expect(requests).toHaveLength(1);
  });

  test("a loop ends after 5 redirects", async () => {
    const { origin, requests } = await serve(redirectTo("/again"));
    const outbound = createOutboundFetch(testConfig({ githubApiUrl: origin }));

    expect((await failureOf(outbound(origin))).code).toBe("too_many_redirects");
    expect(requests).toHaveLength(6);
  });

  test("the caller can ask for the redirect itself, or for an error", async () => {
    const { origin, requests } = await serve(redirectTo("https://evil.test/"));
    const outbound = createOutboundFetch(testConfig({ githubApiUrl: origin }));

    const response = await outbound(origin, { redirect: "manual" });
    expect(response.status).toBe(301);
    expect(response.headers.get("location")).toBe("https://evil.test/");
    expect((await failureOf(outbound(origin, { redirect: "error" }))).code).toBe(
      "redirect_refused",
    );
    expect(requests).toHaveLength(2);
  });

  test("a redirect without an address is an answer", async () => {
    const { origin } = await serve((_, response) => response.writeHead(302).end("no address"));
    const response = await createOutboundFetch(testConfig({ githubApiUrl: origin }))(origin);
    expect(response.status).toBe(302);
    expect(await response.text()).toBe("no address");
  });
});

describe("the time limit", () => {
  const SERVICES = [
    ["githubApiUrl", 15_000],
    ["githubWebUrl", 15_000],
    ["npmRegistryUrl", 10_000],
    ["pypiUrl", 10_000],
  ] as const;

  /** Only the timers of this process stand still. The connections are real. */
  const stopClock = () => vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });

  /** Checks that the call runs until just before the limit, and ends at the limit. */
  async function expectEndAt(limit: number, call: Promise<unknown>) {
    const ended = vi.fn();
    const failure = failureOf(call).finally(ended);
    await vi.advanceTimersByTimeAsync(limit - 1);
    await new Promise((resolve) => setImmediate(resolve));
    expect(ended).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(1);
    return failure;
  }

  // NR-005 "Slow and hanging services": GitHub calls end after 15 s and registry calls after 10 s
  test.each(SERVICES)(
    "a server of %s that never answers ends after %i ms",
    async (field, limit) => {
      const arrived = Promise.withResolvers<void>();
      const { origin } = await serve(() => arrived.resolve());
      stopClock();
      const call = createOutboundFetch(testConfig({ [field]: origin }))(
        `${origin}/login/oauth/access_token`,
      );
      await arrived.promise;

      expect(await expectEndAt(limit, call)).toMatchObject({
        code: "timeout",
        host: new URL(origin).host,
      });
    },
  );

  test.each(SERVICES)("a body of %s that drips ends after %i ms too", async (field, limit) => {
    const dripped = Promise.withResolvers<void>();
    const closed = Promise.withResolvers<void>();
    let drops = 0;
    const { origin } = await serve((_, response) => {
      const drip = setInterval(() => {
        response.write("x");
        if (++drops === 5) dripped.resolve();
      }, 2);
      response.on("close", () => {
        clearInterval(drip);
        closed.resolve();
      });
    });
    stopClock();
    const call = createOutboundFetch(testConfig({ [field]: origin }))(
      `${origin}/login/oauth/access_token`,
    );
    await dripped.promise;

    expect((await expectEndAt(limit, call)).code).toBe("timeout");
    // The connection is given up as well.
    await closed.promise;
  });

  test("redirects share one limit", async () => {
    const second = Promise.withResolvers<void>();
    const { origin } = await serve((request, response) => {
      if (request.url === "/slow") second.resolve();
      else setTimeout(() => redirectTo("/slow")(request, response), 9_000);
    });
    const arrived = vi.fn();
    stopClock();
    const call = createOutboundFetch(testConfig({ githubApiUrl: origin }))(origin);
    const failure = failureOf(call);
    void second.promise.then(arrived);
    await vi.waitFor(() => expect(vi.getTimerCount()).toBeGreaterThan(1));
    await vi.advanceTimersByTimeAsync(9_000);
    await second.promise;
    await vi.advanceTimersByTimeAsync(6_000);

    expect((await failure).code).toBe("timeout");
  });

  test("a connection that is never set up ends within the limit", async () => {
    const connected = Promise.withResolvers<void>();
    // Accepts the connection and never answers the TLS handshake.
    const silent = await listen(createSocketServer(() => connected.resolve()));
    cleanups.push(() => silent.close());
    const origin = `https://127.0.0.1:${portOf(silent)}`;
    stopClock();
    const failure = failureOf(createOutboundFetch(testConfig({ githubApiUrl: origin }))(origin));
    await connected.promise;
    await vi.advanceTimersByTimeAsync(15_000);

    expect(["timeout", "network"]).toContain((await failure).code);
  });

  test("no timer is left behind", async () => {
    const { origin } = await serve((_, response) => response.end("ok"));
    const outbound = createOutboundFetch(testConfig({ githubApiUrl: origin }));
    const clear = vi.spyOn(globalThis, "clearTimeout");
    const set = vi.spyOn(globalThis, "setTimeout");

    await outbound(origin);

    const deadline = set.mock.results[set.mock.calls.findIndex(([, ms]) => ms === 15_000)];
    expect(clear.mock.calls.map(([timer]) => timer)).toContain(deadline?.value);
  });
});

describe("cancelling", () => {
  test("before the call: nothing is sent, and the reason of the caller comes back", async () => {
    const { origin, requests } = await serve((_, response) => response.end());
    const outbound = createOutboundFetch(testConfig({ githubApiUrl: origin }));

    await expect(outbound(origin, { signal: AbortSignal.abort() })).rejects.toMatchObject({
      name: "AbortError",
    });
    expect(requests).toEqual([]);
  });

  test.each(["headers", "body"])("while waiting for the %s", async (part) => {
    const arrived = Promise.withResolvers<void>();
    const closed = Promise.withResolvers<void>();
    const { origin } = await serve((_, response) => {
      if (part === "body") response.write("half");
      response.on("close", closed.resolve);
      arrived.resolve();
    });
    const caller = new AbortController();
    const reason = new Error("shutting down");
    const call = createOutboundFetch(testConfig({ githubApiUrl: origin }))(origin, {
      signal: caller.signal,
    });
    const outcome = expect(call).rejects.toBe(reason);
    await arrived.promise;
    caller.abort(reason);

    await outcome;
    await closed.promise;
  });
});

describe("the answer", () => {
  const answering = async (handler: RequestListener) => {
    const { origin, requests } = await serve(handler);
    return {
      origin,
      requests,
      outbound: createOutboundFetch(testConfig({ githubApiUrl: origin })),
    };
  };

  test("has the status, headers, address and body of the server", async () => {
    const { origin, outbound, requests } = await answering((_, response) => {
      response.writeHead(404, "Gone Away", { etag: '"1"', "content-type": "application/json" });
      response.end('{"message":"no"}');
    });

    const response = await outbound(`${origin}/a?b=c`, {
      method: "PUT",
      headers: { "x-test": "1" },
      body: "text",
    });

    expect(response).toBeInstanceOf(Response);
    expect(response).toMatchObject({
      status: 404,
      statusText: "Gone Away",
      url: `${origin}/a?b=c`,
    });
    expect(response.headers.get("etag")).toBe('"1"');
    expect(await response.clone().json()).toEqual({ message: "no" });
    expect(await response.json()).toEqual({ message: "no" });
    expect(requests[0]).toMatchObject({ method: "PUT", url: "/a?b=c" });
    expect(requests[0]?.headers).toMatchObject({ "x-test": "1", "content-length": "4" });
  });

  test.each([204, 304])("a %i has no body", async (status) => {
    const { origin, outbound } = await answering((_, response) => response.writeHead(status).end());
    const response = await outbound(origin);
    expect(response.status).toBe(status);
    expect(response.body).toBeNull();
  });

  test("a body of exactly the limit is complete, and one byte more is refused", async () => {
    const { origin, outbound } = await answering((request, response) => {
      response.end(Buffer.alloc(MAX_RESPONSE_BYTES + Number(request.url === "/more"), 7));
    });

    const body = await (await outbound(origin)).bytes();
    expect(body.byteLength).toBe(MAX_RESPONSE_BYTES);
    expect(body.every((byte) => byte === 7)).toBe(true);
    expect((await failureOf(outbound(`${origin}/more`))).code).toBe("too_large");
  });

  test("the limit counts the bytes after decompression", async () => {
    const compressed = gzipSync(Buffer.alloc(MAX_RESPONSE_BYTES + 1));
    expect(compressed.byteLength).toBeLessThan(MAX_RESPONSE_BYTES / 100);
    const { origin, outbound } = await answering((_, response) => {
      response.writeHead(200, { "content-encoding": "gzip" }).end(compressed);
    });

    expect((await failureOf(outbound(origin))).code).toBe("too_large");
  });

  test("an endless body is given up at the limit", async () => {
    const closed = Promise.withResolvers<void>();
    const { origin, outbound } = await answering((_, response) => {
      const part = Buffer.alloc(1_024 * 1_024);
      const send = () => {
        while (!response.destroyed && response.write(part));
      };
      response.on("drain", send).on("close", closed.resolve);
      send();
    });

    expect((await failureOf(outbound(origin))).code).toBe("too_large");
    await closed.promise;
  });

  test("tiny parts are copied into one buffer in the right order", async () => {
    const PARTS = 100_000;
    const part = (index: number) => Uint8Array.of(index % 251);
    let index = 0;
    const body = new ReadableStream<Uint8Array>({
      pull(controller) {
        if (index < PARTS) controller.enqueue(part(index++));
        else controller.close();
      },
    });
    stubNetwork(() => new Response(body));

    const bytes = await (await createOutboundFetch(PRODUCTION)(API)).bytes();

    expect(bytes.byteLength).toBe(PARTS);
    expect(bytes.every((byte, at) => byte === at % 251)).toBe(true);
  });
});

describe("the connection", () => {
  test("is used again after a complete answer", async () => {
    const { origin, requests } = await serve((_, response) => response.end("ok"));
    const outbound = createOutboundFetch(testConfig({ githubApiUrl: origin }));

    await outbound(origin);
    // Node.js gives a connection free one step after the end of the body.
    await new Promise((resolve) => setTimeout(resolve));
    await outbound(origin);

    expect(new Set(requests.map(({ socket }) => socket)).size).toBe(1);
  });

  test("is refused when the certificate is not trusted", async () => {
    const folder = mkdtempSync(join(tmpdir(), "devboard-outbound-"));
    cleanups.push(() => rmSync(folder, { recursive: true, force: true }));
    const [key, cert] = [join(folder, "key.pem"), join(folder, "cert.pem")];
    execFileSync(
      "openssl",
      [
        ...["req", "-x509", "-newkey", "ec", "-pkeyopt", "ec_paramgen_curve:prime256v1", "-nodes"],
        ...["-days", "1", "-subj", "/CN=localhost", "-addext", "subjectAltName=DNS:localhost"],
        ...["-keyout", key, "-out", cert],
      ],
      { stdio: "ignore" },
    );
    const asked = vi.fn();
    const server = createSecureServer({ key: readFileSync(key), cert: readFileSync(cert) }, asked);
    await listen(server);
    cleanups.push(() => server.close());
    const origin = `https://localhost:${portOf(server)}`;

    const error = await failureOf(
      createOutboundFetch(testConfig({ githubApiUrl: origin }))(origin),
    );

    expect(error).toMatchObject({
      code: "network",
      cause: { code: "DEPTH_ZERO_SELF_SIGNED_CERT" },
    });
    expect(asked).not.toHaveBeenCalled();
  });

  test("cannot be replaced by a dispatcher of the caller", async () => {
    const { origin } = await serve((_, response) => response.end("direct"));
    const dispatch = vi.fn();
    const init = { dispatcher: { dispatch } } as RequestInit;

    const response = await createOutboundFetch(testConfig({ githubApiUrl: origin }))(origin, init);

    expect(await response.text()).toBe("direct");
    expect(dispatch).not.toHaveBeenCalled();
  });

  test("is not tried again after a failure", async () => {
    const { origin, requests } = await serve((request) => request.socket.destroy());
    const outbound = createOutboundFetch(testConfig({ githubApiUrl: origin }));

    expect((await failureOf(outbound(origin))).code).toBe("network");
    expect(requests).toHaveLength(1);
  });
});

describe("an error", () => {
  const SECRETS = {
    path: `/repos/${MARKER}/${MARKER}?q=${MARKER}`,
    init: { method: "POST", headers: { authorization: `Bearer ${MARKER}` }, body: MARKER },
  };

  /** Neither the error nor the log line may hold a part of the request or of the answer. */
  function expectClean(error: OutboundError) {
    expect(inspect(error, { depth: 10, showHidden: true })).not.toContain(MARKER);
    const lines: string[] = [];
    createLogger((line) => lines.push(line)).error(
      "outbound call failed",
      { reason: error.code, host: error.host },
      error,
    );
    expect(lines).toHaveLength(1);
    expect(lines[0]).not.toContain(MARKER);
    return JSON.parse(lines[0] ?? "") as Record<string, unknown>;
  }

  test("of the network has the code of Node.js, and the log shows it", async () => {
    const { origin } = await serve((request) => request.socket.destroy());
    const outbound = createOutboundFetch(testConfig({ githubApiUrl: origin }));

    const error = await failureOf(outbound(origin + SECRETS.path, SECRETS.init));

    const { host } = new URL(origin);
    expect(error.message).toBe(`Request to ${host} failed: network`);
    expect(expectClean(error)).toMatchObject({
      reason: "network",
      host,
      err: { class: "OutboundError", code: "UND_ERR_SOCKET" },
    });
  });

  test.each([
    ["not_allowed", "https://evil.test", {}],
    ["invalid_request", API, { headers: { authorization: `Bearer ${MARKER}\n${MARKER}` } }],
    ["invalid_request", API, { method: MARKER + " " }],
  ])("%s holds nothing of the request", async (code, origin, init) => {
    const { network } = stubNetwork();

    const error = await failureOf(
      createOutboundFetch(PRODUCTION)(origin + SECRETS.path, { ...SECRETS.init, ...init }),
    );

    expect(error).toMatchObject({ code, host: new URL(origin).host });
    expect(expectClean(error)).toMatchObject({ reason: code });
    expect(network).not.toHaveBeenCalled();
  });

  test("of an address that cannot be parsed has no host", async () => {
    const error = await failureOf(createOutboundFetch(PRODUCTION)(`https://[${MARKER}`));

    expect(error.host).toBeUndefined();
    expect(error.message).toBe("Request to an unreadable address failed: not_allowed");
    expectClean(error);
  });

  test("of a refused redirect holds nothing of the new address", async () => {
    const { origin } = await serve(redirectTo(`https://${MARKER}.test/${MARKER}`));
    const error = await failureOf(
      createOutboundFetch(testConfig({ githubApiUrl: origin }))(origin),
    );
    expectClean(error);
  });

  test("of a body that breaks off or cannot be decompressed is one of the network", async () => {
    const { origin } = await serve((request, response) => {
      if (request.url === "/gzip") {
        response.writeHead(200, { "content-encoding": "gzip" }).end(MARKER);
      } else {
        response.writeHead(200, { "content-length": "100" });
        response.write(MARKER, () => response.destroy());
      }
    });
    const outbound = createOutboundFetch(testConfig({ githubApiUrl: origin }));

    for (const path of ["/gzip", "/half"]) {
      const error = await failureOf(outbound(origin + path));
      expect(error.code).toBe("network");
      expectClean(error);
    }
  });

  test("without a known cause has none", async () => {
    vi.stubGlobal("fetch", () => Promise.reject(new TypeError(MARKER)));
    const error = await failureOf(createOutboundFetch(PRODUCTION)(API));
    expect(error).toMatchObject({ code: "network", host: "api.github.com" });
    expect(error.cause).toBeUndefined();
    expectClean(error);
  });
});
