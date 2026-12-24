import { once } from "node:events";
import {
  createServer,
  request,
  type IncomingMessage,
  type RequestListener,
  type Server,
} from "node:http";
import type { AddressInfo } from "node:net";
import { text } from "node:stream/consumers";
import { afterEach, expect, test } from "vitest";
import { signedInFront } from "./front";

const servers: Server[] = [];
afterEach(() => servers.splice(0).forEach((server) => server.close().closeAllConnections()));

async function listen(handler: RequestListener): Promise<string> {
  const server = createServer(handler).listen(0, "127.0.0.1");
  servers.push(server);
  await once(server, "listening");
  return `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
}

/** DevBoard behind the front, and the last request that it got. */
async function open(answer: RequestListener) {
  const seen: { request?: IncomingMessage; body?: string } = {};
  const app = await listen((question, response) => {
    void text(question).then((body) => {
      Object.assign(seen, { request: question, body });
      answer(question, response);
    });
  });
  const front = await listen(signedInFront({ appUrl: app, session: "__Host-session=made-up" }));
  return { app, front, seen };
}

test("adds the session on its way to DevBoard, in place of what the browser sends", async () => {
  const { app, front, seen } = await open((_request, response) => response.end("page"));
  const answer = await fetch(`${front}/apps?sort=name`, {
    method: "POST",
    headers: { Cookie: "other=1", Origin: front },
    body: "text",
  });
  expect(await answer.text()).toBe("page");
  expect(seen.body).toBe("text");
  expect(seen.request?.method).toBe("POST");
  expect(seen.request?.url).toBe("/apps?sort=name");
  expect(seen.request?.headers).toMatchObject({
    cookie: "__Host-session=made-up",
    host: new URL(app).host,
    origin: app,
  });
});

test("the browser never gets a cookie, and stays at the front after a redirect", async () => {
  const { app, front } = await open((_request, response) => {
    response.writeHead(307, {
      "Set-Cookie": "__Host-session=new",
      Location: `${app}/sign-in`,
      "Content-Security-Policy": "default-src 'self'",
    });
    response.end();
  });
  const answer = await fetch(front, { redirect: "manual" });
  expect(answer.status).toBe(307);
  expect(answer.headers.get("set-cookie")).toBeNull();
  expect(answer.headers.get("location")).toBe("/sign-in");
  expect(answer.headers.get("content-security-policy")).toBe("default-src 'self'");
});

test("no path leads to another host", async () => {
  const { front, seen } = await open((_request, response) => response.end());
  const { port } = new URL(front);
  const question = request({ host: "127.0.0.1", port, path: "//outside.example/page" }).end();
  const [answer] = (await once(question, "response")) as [IncomingMessage];
  answer.resume();
  expect(answer.statusCode).toBe(200);
  expect(seen.request?.url).toBe("//outside.example/page");
});

test("answers 502 when DevBoard is gone", async () => {
  const front = await listen(signedInFront({ appUrl: "http://127.0.0.1:1", session: "a=b" }));
  expect((await fetch(front)).status).toBe(502);
});
