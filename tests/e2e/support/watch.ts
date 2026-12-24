import { once } from "node:events";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import type { BrowserContext } from "@playwright/test";

/** What the page itself may reach: the ports of this machine. */
const LOCAL = "localhost,127.0.0.1";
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

/**
 * A proxy for everything that is not on this machine. It refuses each request, so none leaves, and keeps
 * the name of the host. Unlike a listener for requests it also sees sockets, workers and `preconnect`.
 */
export async function startOutsideProxy() {
  const hosts = new Set<string>();
  const server = createServer((request, response) => {
    const { hostname, port } = new URL(request.url ?? "", "http://unknown.invalid");
    hosts.add(`${hostname}:${port || "80"}`);
    response.destroy();
  });
  server.on("connect", ({ url = "" }, socket) => {
    hosts.add(url);
    // Not a status: WebKit gives that to the page as an answer.
    socket.destroy();
  });
  server.listen(0, "127.0.0.1");
  await once(server, "listening");

  return {
    settings: {
      server: `http://127.0.0.1:${(server.address() as AddressInfo).port}`,
      bypass: LOCAL,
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
      await closed;
    },
  };
}
export type OutsideProxy = Awaited<ReturnType<typeof startOutsideProxy>>;
