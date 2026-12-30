/**
 * The two pages that `pnpm github:register` shows on this computer while it runs: the form that sends
 * the manifest to GitHub, and the address to which GitHub sends the browser back.
 *
 * Every other program and every open website can also reach a loopback port, on both computers if the
 * owner comes through `ssh -L`. So the printed address holds a random key. The first browser that shows
 * it gets a cookie in its place, and only this browser gets the form. The way back needs the cookie and
 * the `state`.
 *
 * What remains:
 * - The key can be seen where the address goes: in the arguments of a browser that is started with it,
 *   in the terminal, in the history of the browser. Who takes it before the owner opens the address
 *   can send an App of their own. That is why register-question.ts asks before anything is saved.
 * - Through `ssh -L`, the port on the owner's own computer is free again when ssh ends, and another
 *   program there can take it. It then gets what the browser sends: the key, or the cookie and the code
 *   from GitHub, with which it can fetch the secrets of the App itself. The register command therefore
 *   tells the owner when to open the address, and to keep ssh open.
 * - A cookie belongs to 127.0.0.1 and not to one port. If the owner's browser visits a page of another
 *   program on another port, that program gets the cookie. It can then load the form and send an App of
 *   its own, or lock the owner out with a cookie of its own. Again only the question protects.
 * - A program with the rights of the owner, or of root, can read the memory and the files of this
 *   command and type into its terminal. Nothing here can stop it.
 */
import { createHash, randomBytes, timingSafeEqual } from "node:crypto";
import { once } from "node:events";
import { createServer, type IncomingMessage, type ServerResponse } from "node:http";
import type { AddressInfo } from "node:net";
import { finished } from "node:stream/promises";

const LOOPBACK = "127.0.0.1";
const COOKIE = "devboard_register";
/** The form of a code is not documented, so this only keeps it inside one part of a path. */
const CODE = /^[\w-]{1,200}$/;
/** Typed in, opened from a terminal, or a reload of the page. */
const OWN_REQUESTS = ["none", "same-origin", undefined];

export interface Arrival {
  readonly code: string;
  /** Tells the browser how it went, before the terminal asks its question. */
  answer(isReceived: boolean): Promise<void>;
}

export interface Listener {
  /** What the owner opens. It holds the key, so it belongs only in the terminal. */
  readonly address: string;
  /** The first right return from GitHub. Fails with the reason of the signal. */
  readonly arrival: Promise<Arrival>;
  close(): Promise<void>;
}

interface Options {
  readonly webUrl: string;
  readonly manifestFor: (redirectUrl: string) => object;
  readonly signal: AbortSignal;
}

const newSecret = () => randomBytes(32).toString("base64url");
const digest = (text: string) => createHash("sha256").update(text).digest();
/** Takes the same time for every wrong value, also for one of another length. */
const isSame = (text: string, expected: string) => timingSafeEqual(digest(text), digest(expected));

const escapeHtml = (text: string) =>
  text
    .replaceAll("&", "&amp;")
    .replaceAll('"', "&quot;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;");

const htmlPage = (title: string, content: string) => `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width">
<meta name="color-scheme" content="light dark">
<title>${title}</title>
</head>
<body>
<main>
<h1>${title}</h1>
${content}
</main>
</body>
</html>
`;

const formPage = (action: string, manifest: object) =>
  htmlPage(
    "Register your GitHub App",
    `<p>DevBoard asks GitHub for a private App that can only read:</p>
<ul><li>Metadata</li><li>Contents</li><li>Issues</li><li>Pull requests</li></ul>
<p>Next, sign in to GitHub with the account that will own DevBoard, and choose Create GitHub App.
You can change the name of the App there.</p>
<form method="post" action="${escapeHtml(action)}">
<input type="hidden" name="manifest" value="${escapeHtml(JSON.stringify(manifest))}">
<button type="submit">Continue to GitHub</button>
</form>`,
  );

const messagePage = (title: string, text: string) => htmlPage(title, `<p>${text}</p>`);

export async function startListener({ webUrl, manifestFor, signal }: Options): Promise<Listener> {
  const [key, state, browser] = [newSecret(), newSecret(), newSecret()];
  const { promise: arrival, resolve, reject } = Promise.withResolvers<Arrival>();
  // The command may already have failed when the signal comes.
  arrival.catch(() => undefined);
  signal.addEventListener("abort", () => reject(signal.reason as Error), { once: true });

  let isOpened = false;
  let isUsed = false;

  const server = createServer();
  server.listen(0, LOOPBACK);
  await once(server, "listening");
  const host = `${LOOPBACK}:${(server.address() as AddressInfo).port}`;
  const address = `http://${host}/`;
  const redirectUrl = `${address}callback`;
  const page = formPage(`${webUrl}/settings/apps/new?state=${state}`, manifestFor(redirectUrl));

  const headers = {
    "content-type": "text/html; charset=utf-8",
    "cache-control": "no-store",
    // Browsers also apply `form-action` to the way back.
    "content-security-policy": `default-src 'none'; form-action 'self' ${webUrl}; base-uri 'none'; frame-ancestors 'none'`,
    "referrer-policy": "no-referrer",
    "x-content-type-options": "nosniff",
  };
  const send = (response: ServerResponse, status: number, html: string) =>
    void response.writeHead(status, headers).end(html);
  const toForm = (response: ServerResponse) =>
    void response.writeHead(303, { ...headers, location: "/" }).end();
  const refuse = (response: ServerResponse, status: number, text: string) =>
    send(response, status, messagePage("This does not work", text));

  const isOwnBrowser = ({ headers: { cookie = "" } }: IncomingMessage) => {
    const [, value = ""] = new RegExp(`(?:^|; )${COOKIE}=([\\w-]+)`).exec(cookie) ?? [];
    return isSame(value, browser);
  };

  /** Changes the key into the cookie, and takes it out of the address bar. */
  function openDoor(response: ServerResponse, query: URLSearchParams): void {
    const [given = "", ...more] = query.getAll("key");
    if (more.length > 0 || !isSame(given, key)) {
      return refuse(response, 403, "Open the complete address from the terminal.");
    }
    if (isOpened) {
      const text =
        "Another browser has opened this address already. If that was not you, stop the command in the terminal with Ctrl+C and run it again.";
      return refuse(response, 403, text);
    }
    isOpened = true;
    response.setHeader("set-cookie", `${COOKIE}=${browser}; HttpOnly; SameSite=Lax; Path=/`);
    toForm(response);
  }

  function showForm(request: IncomingMessage, response: ServerResponse, query: URLSearchParams) {
    if (!OWN_REQUESTS.includes(request.headers["sec-fetch-site"])) {
      return refuse(response, 403, "Type the address from the terminal into your browser.");
    }
    if (!isOwnBrowser(request)) return openDoor(response, query);
    return query.has("key") ? toForm(response) : send(response, 200, page);
  }

  function takeCode(request: IncomingMessage, response: ServerResponse, query: URLSearchParams) {
    const [given = "", ...more] = query.getAll("state");
    if (more.length > 0 || !isSame(given, state) || !isOwnBrowser(request)) {
      const text = "This answer does not belong to the registration that runs in the terminal.";
      return refuse(response, 403, text);
    }
    const code = query.get("code") ?? "";
    if (!CODE.test(code)) {
      return refuse(
        response,
        400,
        "GitHub sent no usable code. Open the address from the terminal again.",
      );
    }
    isUsed = true;
    resolve({
      code,
      async answer(isReceived) {
        if (isReceived) {
          const text =
            "Go back to the terminal and answer its question. Nothing is saved before that. You can close this page.";
          send(response, 200, messagePage("One question is left", text));
        } else {
          refuse(response, 502, "The App was not saved. Read in the terminal what to do next.");
        }
        // A browser that is gone does not change the result.
        await finished(response).catch(() => undefined);
      },
    });
  }

  server.on("request", (request, response) => {
    // A website whose name was pointed to this computer (DNS rebinding) sends its own name.
    if (request.headers.host !== host) return refuse(response, 403, "Unknown host.");
    if (request.method !== "GET") return refuse(response, 405, "Only GET is possible here.");
    const url = URL.parse(String(request.url), address);
    if (url?.pathname !== "/" && url?.pathname !== "/callback") {
      return refuse(response, 404, "There is no such page.");
    }
    if (isUsed)
      return refuse(response, 410, "This address was used already. Look at the terminal.");
    return url.pathname === "/"
      ? showForm(request, response, url.searchParams)
      : takeCode(request, response, url.searchParams);
  });

  return {
    address: `${address}?key=${key}`,
    arrival,
    async close() {
      const closed = once(server, "close");
      server.close();
      server.closeAllConnections();
      await closed;
    },
  };
}
