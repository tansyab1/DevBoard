import { once } from "node:events";
import {
  createServer,
  request,
  type IncomingMessage,
  type OutgoingHttpHeaders,
  type RequestListener,
  type Server,
} from "node:http";
import { readFileSync } from "node:fs";
import {
  connect as connectHttp2,
  createServer as createHttp2Server,
  type IncomingHttpHeaders as Http2Headers,
} from "node:http2";
import { connect, type AddressInfo } from "node:net";
import { join } from "node:path";
import { text } from "node:stream/consumers";
import { afterEach, describe, expect, test } from "vitest";
import { listenLocally, signedInFront } from "./front";

const servers: Server[] = [];
afterEach(() => servers.splice(0).forEach((server) => server.close().closeAllConnections()));

const SESSION = "__Host-session=made-up";

async function listen(handler: RequestListener): Promise<string> {
  const server = createServer(handler);
  servers.push(server);
  await listenLocally(server, 0);
  return addressOf(server);
}
const addressOf = (server: Pick<Server, "address">) =>
  `http://127.0.0.1:${(server.address() as AddressInfo).port}`;

/** The front knows its own address, which is only known once it listens. */
async function openFront(appUrl: string): Promise<string> {
  const server = createServer();
  servers.push(server);
  await listenLocally(server, 0);
  const frontUrl = addressOf(server);
  server.on("request", signedInFront({ appUrl, frontUrl, session: SESSION }));
  return frontUrl;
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
  const front = await openFront(app);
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
  expect(await ask(front, {}, "//outside.example/page")).toBe(200);
  expect(seen.request?.url).toBe("//outside.example/page");
});

test("answers 502 when DevBoard is gone", async () => {
  const front = await openFront("http://127.0.0.1:1");
  expect((await fetch(front)).status).toBe(502);
});

/** The status for a request with these headers, which `fetch` would not send. */
async function ask(front: string, headers: OutgoingHttpHeaders, path = "/"): Promise<number> {
  const { port } = new URL(front);
  const question = request({ host: "127.0.0.1", port, path, headers, method: "POST" }).end();
  const [answer] = (await once(question, "response")) as [IncomingMessage];
  answer.resume();
  return answer.statusCode ?? 0;
}

describe("Lighthouse CI repeats a failed run without a word", () => {
  test.each([500, 503])("so a page that failed once with %i keeps failing", async (status) => {
    let left = 1;
    const { front } = await open((_request, response) => {
      response.statusCode = left-- > 0 ? status : 200;
      response.end("page");
    });
    expect((await fetch(front)).status).toBe(status);
    expect((await fetch(front)).status).toBe(status);
    expect((await fetch(front)).status).toBe(status);
  });

  test("also when DevBoard was gone for a moment", async () => {
    let isGone = true;
    const { front } = await open((question, response) => {
      if (isGone) question.socket.destroy();
      else response.end("page");
    });
    expect((await fetch(front)).status).toBe(502);
    isGone = false;
    expect((await fetch(front)).status).toBe(502);
  });

  test("another file, or an answer that is no failure of DevBoard, changes nothing", async () => {
    let status = 500;
    const { front } = await open((_request, response) => {
      response.statusCode = status;
      response.end("page");
    });
    expect((await fetch(`${front}/api/v1/apps`)).status).toBe(500);
    status = 404;
    expect((await fetch(front)).status).toBe(404);
    expect((await fetch(front, { headers: { Origin: "https://other.example" } })).status).toBe(403);
    status = 200;
    expect((await fetch(front)).status).toBe(200);
    expect((await fetch(`${front}/api/v1/apps`)).status).toBe(200);
  });
});

describe("who may ask with the session of the owner", () => {
  test.each([
    ["another name", () => "evil.example"],
    ["another name with the port", (port: string) => `evil.example:${port}`],
    ["another name of this machine", (port: string) => `localhost:${port}`],
    ["a name that begins the same", (port: string) => `127.0.0.1:${port}.evil.example`],
    ["no port", () => "127.0.0.1"],
    ["another port", () => "127.0.0.1:1"],
  ])("421 for the host: %s", async (_name, host) => {
    const { front, seen } = await open((_request, response) => response.end());
    expect(await ask(front, { host: host(new URL(front).port) })).toBe(421);
    expect(seen.request).toBeUndefined();
  });

  // `request` always names a host, and Node refuses HTTP/1.1 without one by itself.
  test("421 without a host, which HTTP/1.0 allows", async () => {
    const { front, seen } = await open((_request, response) => response.end());
    const socket = connect(Number(new URL(front).port), "127.0.0.1");
    socket.write("GET / HTTP/1.0\r\n\r\n");
    expect(await text(socket)).toMatch(/^HTTP\/1\.1 421 /);
    expect(seen.request).toBeUndefined();
  });

  test.each([
    ["another site", () => "https://evil.example"],
    ["another scheme", (host: string) => `https://${host}`],
    ["an address that begins the same", (host: string) => `http://${host}.evil.example`],
    ["a page without an origin", () => "null"],
    ["nothing", () => ""],
  ])("403 for the origin: %s", async (_name, origin) => {
    const { front, seen } = await open((_request, response) => response.end());
    expect(await ask(front, { origin: origin(new URL(front).host) })).toBe(403);
    expect(seen.request).toBeUndefined();
  });

  test("HTTP/2 names the host in another header, which counts the same", async () => {
    const { app, seen } = await open((_request, response) => response.end());
    const server = createHttp2Server();
    await listenLocally(server, 0);
    const frontUrl = addressOf(server);
    server.on("request", signedInFront({ appUrl: app, frontUrl, session: SESSION }));
    const client = connectHttp2(frontUrl);
    const statusOf = async (headers: Http2Headers) => {
      const stream = client.request(headers).resume();
      const [answer] = (await once(stream, "response")) as [Http2Headers];
      return answer[":status"];
    };
    try {
      expect(await statusOf({ ":authority": "evil.example" })).toBe(421);
      expect(await statusOf({ host: "evil.example" })).toBe(421);
      const { host } = new URL(frontUrl);
      expect(await statusOf({ ":authority": host, host: "evil.example" })).toBe(421);
      expect(seen.request).toBeUndefined();
      expect(await statusOf({ ":authority": host })).toBe(200);
      expect(seen.request?.headers.cookie).toBe(SESSION);
    } finally {
      client.close();
      server.close();
    }
  });
});

describe("where it listens", () => {
  test("on the loopback address of this machine only", async () => {
    const server = createServer();
    servers.push(server);
    await listenLocally(server, 0);
    expect(server.address()).toMatchObject({ address: "127.0.0.1", family: "IPv4" });
  });

  test("lighthouse.ts opens its port in this way only, and names the address of lighthouserc.json", () => {
    const code = readFileSync(join(import.meta.dirname, "lighthouse.ts"), "utf8");
    expect(code.match(/\blisten\w*(?=\()/g)).toEqual(["listenLocally"]);
    const { ci } = JSON.parse(readFileSync("lighthouserc.json", "utf8")) as {
      ci: { collect: { url: string[] } };
    };
    const [, port] = /const PORT = ([\d_]+);/.exec(code) ?? [];
    expect(code).toContain("const FRONT_URL = `https://localhost:${PORT}`;");
    for (const url of ci.collect.url) {
      expect(new URL(url).origin).toBe(`https://localhost:${port?.replace("_", "")}`);
    }
  });
});

test("an overview without its apps is never measured", () => {
  const code = readFileSync(join(import.meta.dirname, "lighthouse.ts"), "utf8");
  const steps = [
    "stack.loadFixture(APPS)",
    "signIn(stack)",
    "expectApps(FRONT_URL, APPS)",
    "ready for",
  ];
  const places = steps.map((step) => code.lastIndexOf(step));
  expect(places.every((place) => place > 0)).toBe(true);
  expect(places).toEqual(places.toSorted((a, b) => a - b));
  // NR-002: "a production build with 50 apps and the mobile profile".
  expect(code).toContain("?? 50)");
});

test("a measurement in which the page lost a file fails, also if only one of the runs did", () => {
  const { ci } = JSON.parse(readFileSync("lighthouserc.json", "utf8")) as {
    ci: {
      collect: { settings: { onlyAudits?: string[] } };
      assert: { assertions: Record<string, unknown> };
    };
  };
  expect(ci.collect.settings.onlyAudits).toContain("errors-in-console");
  expect(ci.assert.assertions["errors-in-console"]).toEqual([
    "error",
    { aggregationMethod: "pessimistic", minScore: 1 },
  ]);
});
