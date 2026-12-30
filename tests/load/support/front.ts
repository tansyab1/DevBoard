import { once } from "node:events";
import { request as requestHttp, type IncomingHttpHeaders, type RequestListener } from "node:http";
import { request as requestHttps } from "node:https";
import type { Server } from "node:net";

/*
 * Lighthouse has no way to sign in without writing the session to a file: its settings, with every header,
 * are part of the report. So the browser gets no session at all. It opens this server, which passes each
 * request on to DevBoard and adds the cookie, that exists only in the memory of this process.
 */

export interface FrontOptions {
  readonly appUrl: string;
  /** The only address under which the front answers, as the browser writes it. */
  readonly frontUrl: string;
  /** The `Cookie` header of the owner. */
  readonly session: string;
  /** The authority of DevBoard's certificate. */
  readonly ca?: string;
}

/** Headers of one connection, which HTTP/2 forbids, and those that this server sets itself. */
const DROPPED = new Set([
  "connection",
  "keep-alive",
  "transfer-encoding",
  "upgrade",
  "cookie",
  "set-cookie",
  "host",
]);
const passedOn = (headers: IncomingHttpHeaders): IncomingHttpHeaders =>
  Object.fromEntries(
    Object.entries(headers).filter(([name]) => !name.startsWith(":") && !DROPPED.has(name)),
  );

/**
 * Why a request may not have the session, as a status. Every program of this machine can reach the front,
 * and so can a page of any site whose name resolves to this machine.
 */
function refusalOf(headers: IncomingHttpHeaders, own: URL): 421 | 403 | undefined {
  // HTTP/2 has `:authority` in place of `host`, and a client may send both.
  const hosts = [headers[":authority"], headers.host].filter((host) => host !== undefined);
  if (hosts.length === 0 || hosts.some((host) => host !== own.host)) return 421;
  return headers.origin === undefined || headers.origin === own.origin ? undefined : 403;
}

/**
 * If the page fails once with a 5xx, it fails with the same one from then on. Lighthouse CI makes up to three
 * attempts for each run and says nothing of those that failed, so one good answer would hide the others. Now
 * every attempt fails, and Lighthouse names the status. An attempt that fails because of Chromium does not
 * come here, and is still repeated.
 */
export function signedInFront({ appUrl, frontUrl, session, ca }: FrontOptions): RequestListener {
  const { protocol, origin, host } = new URL(appUrl);
  const own = new URL(frontUrl);
  const request = protocol === "https:" ? requestHttps : requestHttp;
  let failure: number | undefined;

  return (question, answer) => {
    const refusal = refusalOf(question.headers, own);
    if (refusal !== undefined) return void answer.writeHead(refusal).end();
    if (question.url === "/") {
      if (failure !== undefined) return void answer.writeHead(failure).end();
      answer.once("close", () => {
        if (answer.statusCode >= 500) failure = answer.statusCode;
      });
    }
    const headers = passedOn(question.headers);
    const passed = request(
      origin,
      {
        method: question.method,
        // Never resolved as an address: "//host/" would take the session elsewhere.
        path: question.url,
        headers: { ...headers, host, cookie: session, ...(headers.origin && { origin }) },
        ...(ca !== undefined && { ca }),
      },
      (received) => {
        const { location, ...others } = passedOn(received.headers);
        const target = location?.startsWith(origin)
          ? location.slice(origin.length) || "/"
          : location;
        answer.writeHead(received.statusCode ?? 502, {
          ...others,
          ...(target !== undefined && { location: target }),
        });
        received.pipe(answer);
      },
    );
    passed.on("error", () => (answer.headersSent ? answer.destroy() : answer.writeHead(502).end()));
    question.pipe(passed);
  };
}

/** Never on another address of this machine: that would offer the session to its network. */
export async function listenLocally(server: Server, port: number): Promise<void> {
  await once(server.listen(port, "127.0.0.1"), "listening");
}
