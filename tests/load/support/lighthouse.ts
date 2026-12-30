import { once } from "node:events";
import { createSecureServer } from "node:http2";
import { request } from "@playwright/test";
import { listenLocally, signedInFront } from "./front";
import { LoadStack } from "./load-stack";
import { expectApps } from "./shown-apps";

/*
 * What Lighthouse measures: a production build in a stack of its own, behind a front that adds the session
 * of the owner. Runs until the standard input closes, and then removes the stack.
 *
 * It measures the overview (S2) with 50 apps, as NR-002 asks. App detail (S3) and the inbox (S4), which
 * NR-002 names too, come with T-129; until then `/` is the only page. To see another number of apps without
 * the limits: `LIGHTHOUSE_APPS=200 pnpm exec lhci collect`.
 *
 * Chromium runs on this machine and drops what it is loading when a container starts or stops. Without a
 * script the page even gets full marks, so lighthouserc.json also asserts `errors-in-console`, for the worst
 * run. If it fails, the scores say nothing: the reports in .lighthouseci name the file and the reason, such
 * as `net::ERR_NETWORK_CHANGED`. Measure again when no other containers start.
 */

/** lighthouserc.json can hold only a fixed address. A second run at the same time fails to start. */
const PORT = 43_480;
const FRONT_URL = `https://localhost:${PORT}`;
const APPS = Number(process.env.LIGHTHOUSE_APPS ?? 50);
const SESSION_COOKIE = "__Host-devboard_session";
/** Where Caddy keeps the certificate that it made for `localhost`. */
const CERTIFICATE = "/data/caddy/certificates/local/localhost/localhost";

/** Signs in through the fake GitHub and gives the `Cookie` header. Nothing of it is written down. */
async function signIn({ appUrl }: LoadStack): Promise<string> {
  const client = await request.newContext({ ignoreHTTPSErrors: true });
  try {
    await client.get(`${appUrl}/auth/github/start`);
    const { cookies } = await client.storageState();
    const session = cookies.find(({ name }) => name === SESSION_COOKIE);
    if (!session) throw new Error("The sign-in gave no session.");
    return `${session.name}=${session.value}`;
  } finally {
    await client.dispose();
  }
}

const inputCloses = once(process.stdin.resume(), "close");
const stack = new LoadStack();
/** The browser speaks HTTP/2 with it, as it does with the real proxy. */
const front = createSecureServer({ allowHTTP1: true });

async function serve(): Promise<void> {
  // First, so that a taken port is known before the stack starts.
  await listenLocally(front, PORT);
  await stack.start();
  await stack.loadFixture(APPS);
  const [cert, key, ca, session] = await Promise.all([
    stack.exec("proxy", ["cat", `${CERTIFICATE}.crt`]),
    stack.exec("proxy", ["cat", `${CERTIFICATE}.key`]),
    stack.proxyAuthority(),
    signIn(stack),
  ]);
  front.setSecureContext({ cert, key });
  const { appUrl } = stack;
  front.on("request", signedInFront({ appUrl, frontUrl: FRONT_URL, session, ca }));
  await expectApps(FRONT_URL, APPS);
  process.stdout.write(`${stack.project} is ready for Lighthouse\n`);
}

try {
  await Promise.race([serve().then(() => inputCloses), inputCloses]);
} finally {
  front.close();
  await stack.remove();
}
// An open connection of the browser or an unfinished start must not keep this process.
process.exit();
