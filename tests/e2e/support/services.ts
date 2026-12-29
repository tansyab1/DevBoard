import { randomBytes } from "node:crypto";
import { once } from "node:events";
import { createServer, get } from "node:http";
import type { AddressInfo } from "node:net";
import { text } from "node:stream/consumers";
import { setTimeout as sleep } from "node:timers/promises";
import { request } from "@playwright/test";
import { Stack, type Service } from "@/tests/system/support/stack";
import { startBrowsers, type BrowsersAddress } from "./browsers";
import { removeOldRuns } from "./runs";

/*
 * What the tests share: the stack of tests/system/support/stack.ts, and the container with the browsers.
 * The process of the test run owns both. It starts each one when the first test asks for it, so a run
 * whose tests need neither starts neither, and it removes them at the end. The processes that run the
 * tests ask over HTTP on the loopback address, below a path that nobody else knows.
 */

const ADDRESS = "DEVBOARD_TEST_SERVICES";
const OVERLAY = "tests/e2e/support/compose.browser.yaml";
const SERVICES_OF_TESTS = ["web", "worker", "db", "fake-github"] as const;
const READY_MS = 300_000;
const POLL_MS = 500;
const CONTROL_PORT = "4012";

/** What a test knows of the running stack. */
export interface RunningStack {
  /** Where the browser finds DevBoard, through the proxy. */
  readonly appUrl: string;
  /** The control interface of the fake GitHub. */
  readonly controlUrl: string;
  readonly containers: Readonly<Record<(typeof SERVICES_OF_TESTS)[number], string>>;
  /** Private to this user, outside the repository, and removed with the stack, also after an abort. */
  readonly folder: string;
}

/** The hosts that outbound-guard.mjs has refused, from the log of a container. */
export const outsideRequestsIn = (log: string): string[] => [
  ...new Set([...log.matchAll(/^\[outside-request\] (\S+)$/gm)].map(([, host = ""]) => host)),
];

async function waitUntilReady(address: string): Promise<void> {
  const client = await request.newContext({ ignoreHTTPSErrors: true });
  const end = Date.now() + READY_MS;
  try {
    for (;;) {
      const status = await client.get(address).then(
        (answer) => answer.status(),
        (error: unknown) => String(error),
      );
      if (status === 200) return;
      if (Date.now() > end) throw new Error(`${address} is not ready: ${status}`);
      await sleep(POLL_MS);
    }
  } finally {
    await client.dispose();
  }
}

async function startStack(stack: Stack): Promise<RunningStack> {
  await stack.start();
  const container = async (service: Service) =>
    (await stack.compose(["ps", "--all", "--quiet", service])).trim();
  const [web = "", worker = "", db = "", github = ""] = await Promise.all(
    SERVICES_OF_TESTS.map(container),
  );
  const control = (await stack.compose(["port", "web", CONTROL_PORT])).trim();
  const running = {
    appUrl: stack.appUrl,
    controlUrl: `http://${control}`,
    containers: { web, worker, db, "fake-github": github },
    folder: stack.folder,
  };
  await waitUntilReady(`${running.appUrl}/readyz`);
  await waitUntilReady(`${running.controlUrl}/health`);
  return running;
}

/** Removes the stack, and then fails if a server asked for an outside host. */
async function endStack(stack: Stack, start: Promise<unknown>): Promise<void> {
  const hasStarted = await start.then(
    () => true,
    () => false,
  );
  const refused: string[] = [];
  try {
    for (const service of hasStarted ? (["web", "worker"] as const) : []) {
      const hosts = outsideRequestsIn(await stack.logs(service));
      refused.push(...hosts.map((host) => `  ${service}: ${host}`));
    }
  } finally {
    await stack.remove();
  }
  if (refused.length > 0) {
    throw new Error(
      `The servers asked for outside hosts, which are refused:\n${refused.join("\n")}`,
    );
  }
}

/** The `globalSetup` of playwright.config.ts. Starts only the small server that the tests ask. */
export default async function openServices(): Promise<() => Promise<void>> {
  removeOldRuns();
  let stack: { readonly item: Stack; readonly running: Promise<RunningStack> } | undefined;
  let browsers: ReturnType<typeof startBrowsers> | undefined;
  const answers: Readonly<Record<string, () => Promise<unknown>>> = {
    stack: () => {
      if (!stack) {
        const item = new Stack([OVERLAY]);
        stack = { item, running: startStack(item) };
      }
      return stack.running;
    },
    browsers: async (): Promise<BrowsersAddress> => {
      const { endpoint, proxySocket } = await (browsers ??= startBrowsers());
      return { endpoint, proxySocket };
    },
  };

  const secretPath = randomBytes(16).toString("hex");
  const server = createServer((question, response) => {
    const [, secret, name = ""] = (question.url ?? "").split("/");
    const answer = secret === secretPath ? answers[name] : undefined;
    if (!answer) return void response.writeHead(404).end();
    answer().then(
      (value) => response.end(JSON.stringify(value)),
      (error: unknown) => response.writeHead(500).end(String(error)),
    );
  }).listen(0, "127.0.0.1");
  await once(server, "listening");
  process.env[ADDRESS] = `http://127.0.0.1:${(server.address() as AddressInfo).port}/${secretPath}`;

  return async () => {
    server.close();
    server.closeAllConnections();
    const ends = await Promise.allSettled([
      stack && endStack(stack.item, stack.running),
      browsers?.then(
        ({ stop }) => stop(),
        () => {},
      ),
    ]);
    const errors = ends.flatMap((end) => (end.status === "rejected" ? [String(end.reason)] : []));
    if (errors.length > 0) throw new Error(errors.join("\n"));
  };
}

/** Asks the process of the test run. `fetch` would give up after five minutes. */
async function ask(name: string): Promise<unknown> {
  const address = process.env[ADDRESS];
  if (!address) throw new Error("playwright.config.ts has not opened the services of the tests.");
  const question = get(`${address}/${name}`, { agent: false });
  const [answer] = (await once(question, "response")) as [
    NodeJS.ReadableStream & { statusCode: number },
  ];
  const body = await text(answer);
  if (answer.statusCode !== 200) throw new Error(body);
  return JSON.parse(body);
}
export const askForStack = () => ask("stack") as Promise<RunningStack>;
export const askForBrowsers = () => ask("browsers") as Promise<BrowsersAddress>;
