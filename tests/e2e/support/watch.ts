import { once } from "node:events";
import { rmSync } from "node:fs";
import { createServer, request as ask, type IncomingMessage, type ServerResponse } from "node:http";
import { connect, type AddressInfo } from "node:net";
import type { Duplex } from "node:stream";
import type { BrowserContext } from "@playwright/test";
import { PROXY_IN_CONTAINER } from "./browsers";

/** The names under which the tests know the servers on this machine. No other name is let through. */
const LOCAL = ["localhost", "127.0.0.1"];
/**
 * Chromium's autofill service. The browser asks it by itself now and then when a page has a form. The proxy
 * refuses it like every other host, but cannot say who asked, so it does not report it: `watchPages()` does, for
 * a page. Exactly this address, because a font or a script from another host of Google must still fail a test.
 */
const ASKED_BY_CHROMIUM = "content-autofill.googleapis.com:443";
const BINDING = "__devboardPolicyViolation";

/** The query of an address can hold the `state` or the code of a sign-in. */
const withoutQueries = (text: string) => text.replace(/\?[^\s'"]*/g, "?…");

/**
 * Collects every violation of a Content Security Policy in all pages of a context, whatever the policy is,
 * also one that only reports. The event names what a document refused. The console names what has no event
 * in the document, such as a violation in a worker or a refused frame.
 */
export async function watchPolicy(context: BrowserContext) {
  const found = new Set<string>();
  await context.exposeBinding(BINDING, (_source, text: string) => {
    found.add(withoutQueries(text));
  });
  await context.addInitScript((binding) => {
    const report = (globalThis as unknown as Record<string, (text: string) => void>)[binding];
    const tell = (event: SecurityPolicyViolationEvent) => {
      const { effectiveDirective, blockedURI, sourceFile, lineNumber, disposition } = event;
      report?.(
        `${effectiveDirective}: ${blockedURI} (${sourceFile}:${lineNumber}, ${disposition})`,
      );
    };
    window.addEventListener("securitypolicyviolation", tell, { capture: true });
  }, BINDING);
  context.on("console", (message) => {
    const isAboutPolicy = /content[ -]security[ -]policy/i.test(message.text());
    if (message.type() === "error" && isAboutPolicy) found.add(withoutQueries(message.text()));
  });

  return {
    /** Fails when something was refused since the last call. */
    async check(): Promise<void> {
      // The answer of a page comes after everything that it has already reported.
      await Promise.all(context.pages().map((page) => page.evaluate(() => 0).catch(() => 0)));
      const violations = [...found];
      found.clear();
      if (violations.length > 0) {
        throw new Error(
          `The page violates its Content Security Policy:\n  ${violations.join("\n  ")}`,
        );
      }
    },
  };
}

interface Target {
  readonly host: string;
  readonly port: string;
  readonly path: string;
}

/** The host as a browser reads it, so that no part of another name can pass for this machine. */
function targetOf(address: string): Target {
  const url = URL.parse(address, "http://unknown.invalid");
  // Not the address itself, whose query can hold a secret.
  if (!url) return { host: "an unreadable address", port: "0", path: "/" };
  return { host: url.hostname, port: url.port || "80", path: url.pathname + url.search };
}

/** Passes a request without TLS on, and its answer back, unchanged. */
function forward(request: IncomingMessage, response: ServerResponse, { host, port, path }: Target) {
  const { method, rawHeaders: headers } = request;
  const onward = ask({ host, port, path, method, headers, agent: false }, (answer) => {
    response.writeHead(answer.statusCode ?? 0, answer.statusMessage, answer.rawHeaders);
    answer.on("error", () => response.destroy()).pipe(response);
  });
  // The browser then sees what it would see without the proxy: a connection that ends without an answer.
  onward.on("error", () => response.destroy());
  // DevBoard refuses upgrades, so no test needs one. Without this, a socket in WebKit would wait for ever.
  onward.on("upgrade", (_answer, server) => {
    server.destroy();
    response.destroy();
  });
  response.on("close", () => onward.destroy());
  request.pipe(onward);
}

/** Connects a browser with a server, for TLS and for sockets, and does not look at what they say. */
function connectBoth(browser: Duplex, { host, port }: Target, first: Buffer): void {
  const server = connect({ host, port: Number(port) }, () => {
    browser.write("HTTP/1.1 200 Connection established\r\n\r\n");
    server.write(first);
    browser.pipe(server).pipe(browser);
  });
  server.on("error", () => browser.destroy()).on("close", () => browser.destroy());
  browser.on("error", () => server.destroy()).on("close", () => server.destroy());
}

/**
 * The proxy of the browsers. It connects them to this machine and to nothing else: it refuses every other
 * host that they ask it for, and keeps its name. Unlike a listener for requests it also sees sockets,
 * workers and `preconnect`. It does not see what asks no proxy, such as WebRTC. That cannot leave the
 * container, but it can leave a browser on this machine.
 *
 * With `socketPath` it serves the browsers of the container (browsers.ts). Browsers on this machine reach
 * local servers without it.
 */
export async function startOutsideProxy(socketPath?: string) {
  const hosts = new Set<string>();
  const connected = new Set<Duplex>();
  const isRefused = ({ host, port }: Target): boolean => {
    if (LOCAL.includes(host)) return false;
    const address = `${host}:${port}`;
    if (address !== ASKED_BY_CHROMIUM) hosts.add(address);
    return true;
  };
  const server = createServer((request, response) => {
    const target = targetOf(request.url ?? "");
    if (isRefused(target)) response.destroy();
    else forward(request, response, target);
  });
  server.on("connect", ({ url = "" }, browser: Duplex, first: Buffer) => {
    // `closeAllConnections()` leaves these out.
    connected.add(browser);
    browser.on("close", () => connected.delete(browser));
    const target = targetOf(`http://${url}`);
    // Not a status: WebKit gives that to the page as an answer.
    if (isRefused(target)) browser.destroy();
    else connectBoth(browser, target, first);
  });
  if (socketPath) {
    // Left behind by a process that was killed. Only one at a time uses the path.
    rmSync(socketPath, { force: true });
    server.listen({ path: socketPath, writableAll: true });
  } else server.listen(0, "127.0.0.1");
  await once(server, "listening");

  return {
    settings: socketPath
      ? { server: PROXY_IN_CONTAINER }
      : {
          server: `http://127.0.0.1:${(server.address() as AddressInfo).port}`,
          bypass: LOCAL.join(","),
        },
    /**
     * Also reports `ASKED_BY_CHROMIUM` if a page of this context asks for it. Playwright names the requests of
     * the pages, and none that the browser makes for itself.
     */
    watchPages(context: BrowserContext): void {
      const { origin } = new URL(`https://${ASKED_BY_CHROMIUM}`);
      context.on("request", (request) => {
        if (URL.parse(request.url())?.origin === origin) hosts.add(ASKED_BY_CHROMIUM);
      });
    },
    /** Fails when the browser asked for an outside host since the last call. */
    check(): void {
      const asked = [...hosts];
      hosts.clear();
      if (asked.length > 0) {
        throw new Error(
          `The browser asked for outside hosts, which are refused:\n  ${asked.join("\n  ")}`,
        );
      }
    },
    async close(): Promise<void> {
      const closed = once(server, "close");
      server.close();
      server.closeAllConnections();
      for (const browser of connected) browser.destroy();
      await closed;
    },
  };
}
export type OutsideProxy = Awaited<ReturnType<typeof startOutsideProxy>>;
