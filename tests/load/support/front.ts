import { request as requestHttp, type IncomingHttpHeaders, type RequestListener } from "node:http";
import { request as requestHttps } from "node:https";

/*
 * Lighthouse has no way to sign in without writing the session to a file: its settings, with every header,
 * are part of the report. So the browser gets no session at all. It opens this server, which passes each
 * request on to DevBoard and adds the cookie, that exists only in the memory of this process.
 */

export interface FrontOptions {
  readonly appUrl: string;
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

export function signedInFront({ appUrl, session, ca }: FrontOptions): RequestListener {
  const { protocol, origin, host } = new URL(appUrl);
  const request = protocol === "https:" ? requestHttps : requestHttp;

  return (question, answer) => {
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
