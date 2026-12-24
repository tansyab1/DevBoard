import { once } from "node:events";
import { createServer, type ServerResponse } from "node:http";
import type { AddressInfo } from "node:net";
import { openWhenAllowed } from "./sign-in";
import { expect, test } from "./test";

const WINDOW_MS = 60_000;
const LIMIT = 2;

/** What DevBoard answers above a limit, and the same without a text. */
const PROBLEM = JSON.stringify({ title: "Too many requests", status: 429 });
const refuse = (response: ServerResponse, body: string, retryAfter: number) => {
  const type = body === "" ? {} : { "Content-Type": "application/problem+json" };
  response.writeHead(429, { "Retry-After": retryAfter, ...type }).end(body);
};

interface Limited {
  readonly address: string;
  /** The paths that were not refused. */
  readonly accepted: () => string[];
  /** Moves the clock of the limit, so that no test depends on the speed of this machine. */
  readonly pass: (ms: number) => Promise<void>;
}

/** A sign-in of two requests, "/start" and "/callback", with a limit that counts like that of DevBoard. */
async function withLimit(body: string, visit: (limited: Limited) => Promise<void>) {
  let time = 0;
  const accepted: { path: string; time: number }[] = [];
  const server = createServer(({ url: path = "" }, response) => {
    if (!["/start", "/callback", "/used"].includes(path)) return void response.writeHead(404).end();
    const recent = accepted.filter((one) => time - one.time < WINDOW_MS);
    const [oldest] = recent;
    if (oldest && recent.length >= LIMIT) {
      const wait = Math.ceil((oldest.time + WINDOW_MS - time) / 1_000);
      return void refuse(response, body, wait);
    }
    accepted.push({ path, time });
    if (path === "/start") return void response.writeHead(303, { Location: "/callback" }).end();
    response.writeHead(200, { "Content-Type": "text/html" }).end("<h1>Signed in</h1>");
  }).listen(0, "127.0.0.1");
  await once(server, "listening");
  try {
    await visit({
      address: `http://127.0.0.1:${(server.address() as AddressInfo).port}`,
      accepted: () => accepted.map(({ path }) => path),
      pass: (ms) => Promise.resolve(void (time += ms)),
    });
  } finally {
    server.close();
    server.closeAllConnections();
  }
}

for (const [name, body] of [
  ["as DevBoard gives it, which Firefox does not show", PROBLEM],
  ["without a text", ""],
] as const) {
  test(`above the limit, the sign-in waits until both of its requests are allowed: an answer ${name}`, async ({
    page,
  }) => {
    await withLimit(body, async ({ address, accepted, pass }) => {
      // Of the two requests that the limit allows, one is used, so the second one of the sign-in is refused.
      expect((await fetch(`${address}/used`)).status).toBe(200);
      await pass(WINDOW_MS / 2);

      const answer = await openWhenAllowed(page, `${address}/start`, pass);

      expect(answer?.status()).toBe(200);
      expect(accepted()).toEqual(["/used", "/start", "/start", "/callback"]);
      await expect(page.getByRole("heading", { name: "Signed in" })).toBeVisible();
    });
  });
}

test("a second refusal is given back, and every other failure stays one", async ({ page }) => {
  let closed = "";
  await withLimit(PROBLEM, async ({ address }) => {
    closed = address;
    for (let count = 0; count < LIMIT; count += 1) await fetch(`${address}/used`);
    const waits: number[] = [];
    const answer = await openWhenAllowed(page, `${address}/start`, (ms) =>
      Promise.resolve(void waits.push(ms)),
    );
    expect(answer?.status()).toBe(429);
    expect(waits).toHaveLength(1);
  });
  await expect(openWhenAllowed(page, closed)).rejects.toThrow(/goto/);
});
