import { spawn } from "node:child_process";
import { randomBytes } from "node:crypto";
import { once } from "node:events";
import { chmodSync, mkdirSync, mkdtempSync } from "node:fs";
import { createServer, connect, type AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createInterface } from "node:readline";
import { fileURLToPath } from "node:url";

/**
 * The browsers of the pinned Playwright container, with its fonts. All pictures come from here, on every
 * machine. The version is that of `@playwright/test`; a test compares the two.
 */
export const IMAGE =
  "mcr.microsoft.com/playwright:v1.66.1-noble@sha256:6e51ecafc37cbc4a35e851b5610767561f89e7f0de7d2e91032b74a24f854199";

/** Creating a container on a busy machine took 280 s, and in CI the image is downloaded first. */
export const BROWSERS_START_MS = 900_000;

const PACKAGES = fileURLToPath(new URL("../../../node_modules", import.meta.url));

const SERVER_PORT = "3000";
/** The proxy as the browsers see it, in the container. Everything they ask for goes there. */
export const PROXY_IN_CONTAINER = "http://127.0.0.1:3128";
const PROXY_SOCKET = "proxy.sock";
const SERVER_SOCKET = "server.sock";

/**
 * Serves the browsers, and passes the connections on that go through the two sockets: to the proxy, and from
 * the tests. Every account of this machine can read the arguments of a process, so Playwright gets the secret
 * path inside it.
 */
const RUN_SERVER = `
  const net = require("node:net");
  const passOnTo = (target) => net.createServer((from) => {
    const to = net.connect(target);
    from.on("error", () => to.destroy()).on("close", () => to.destroy());
    to.on("error", () => from.destroy()).on("close", () => from.destroy());
    from.pipe(to).pipe(from);
  });
  passOnTo("/run/devboard/${PROXY_SOCKET}").listen(${new URL(PROXY_IN_CONTAINER).port}, "127.0.0.1");
  passOnTo(${SERVER_PORT}).listen({ path: "/run/devboard/${SERVER_SOCKET}", writableAll: true });
  const path = "/" + process.env.SECRET_PATH;
  process.argv.push("cli.js", "run-server", "--host", "127.0.0.1", "--port", "${SERVER_PORT}", "--path", path);
  require("./node_modules/@playwright/test/cli.js");`;

/**
 * Ends with its standard input, so it also ends when the test run is killed, and with the server, so a server
 * that does not start is not waited for. The shell gives a program in the background an empty input. The
 * server is killed at once, because it would wait for a browser that is still open.
 */
const SERVE = `
node -e "$RUN_SERVER" &
server=$!
exec 3<&0
{ cat <&3 > /dev/null; kill -KILL $server; } &
wait $server`;

/** Also removes the folder of the socket when the test run is killed, because the container ends then. */
const RUN_AND_REMOVE = 'docker run "$@"; code=$?; rm -rf -- "$SOCKET_FOLDER"; exit $code';

/** What a test needs to use the browsers. */
export interface BrowsersAddress {
  readonly endpoint: string;
  /** Where the proxy of watch.ts has to listen. */
  readonly proxySocket: string;
}
export interface Browsers extends BrowsersAddress {
  readonly stop: () => Promise<void>;
}

/** Gives the server of the container an address on this machine, and on no other. */
async function publish(socketPath: string) {
  const server = createServer((test) => {
    const browsers = connect(socketPath);
    test.on("error", () => browsers.destroy()).on("close", () => browsers.destroy());
    browsers.on("error", () => test.destroy()).on("close", () => test.destroy());
    test.pipe(browsers).pipe(test);
  });
  await once(server.listen(0, "127.0.0.1"), "listening");
  return { server, port: (server.address() as AddressInfo).port };
}

/**
 * The container has no network, only its own loopback. So nothing can leave it that does not ask the proxy,
 * such as WebRTC. Chromium also ends its connections whenever an address of its machine changes, and here
 * every container that starts or stops changes one. A page still has the same address inside and outside:
 * the proxy of watch.ts, in the process of the test, connects the browsers to this machine. The two sides
 * meet at sockets in a folder that both have. Without a network, `navigator.onLine` is false in Chromium
 * and WebKit.
 *
 * Not tested with Docker Desktop on macOS, which may not pass on such a socket. The way out there is
 * `DEVBOARD_TEST_BROWSERS=host`, but not for the pictures, which always come from this container.
 *
 * Another program takes the place of the server in a test only.
 */
export async function startBrowsers(program = RUN_SERVER): Promise<Browsers> {
  const secretPath = randomBytes(16).toString("hex");
  const name = `devboard-browsers-${randomBytes(4).toString("hex")}`;
  // Only this user can open the folder. The account in the container is another one, and gets the inner one.
  const folder = mkdtempSync(join(tmpdir(), "devboard-proxy-"));
  const shared = join(folder, "shared");
  mkdirSync(shared);
  chmodSync(shared, 0o777);
  const options = [
    ["--name", name],
    ["--network", "none"],
    ["--volume", `${shared}:/run/devboard`],
    ["--platform", "linux/amd64"],
    ["--user", "pwuser"],
    ["--cap-drop", "ALL"],
    ["--security-opt", "no-new-privileges"],
    ["--shm-size", "1g"],
    ["--workdir", "/work"],
    ["--volume", `${PACKAGES}:/work/node_modules:ro`],
    ["--env", "SECRET_PATH"],
    ["--env", "RUN_SERVER"],
  ].flat();
  const child = spawn(
    "sh",
    [
      ...["-c", RUN_AND_REMOVE, "sh"],
      ...["--rm", "--init", "--interactive", ...options, IMAGE, "sh", "-c", SERVE],
    ],
    {
      // Otherwise Ctrl+C reaches the client of Docker before the test run has ended.
      detached: true,
      env: { ...process.env, SECRET_PATH: secretPath, RUN_SERVER: program, SOCKET_FOLDER: folder },
      stdio: ["pipe", "pipe", "pipe"],
    },
  );
  const ended = once(child, "exit");
  child.stdin.on("error", () => {});
  const stop = async () => {
    child.stdin.end();
    await ended;
  };

  const output: string[] = [];
  child.stderr.setEncoding("utf8").on("data", (text: string) => output.push(text));
  for await (const line of createInterface({ input: child.stdout })) {
    output.push(line);
    if (!line.includes("ws://")) continue;
    // Otherwise the container stops as soon as nobody has read its next lines.
    child.stdout.resume();
    const { server, port } = await publish(join(shared, SERVER_SOCKET));
    return {
      endpoint: `ws://127.0.0.1:${port}/${secretPath}`,
      proxySocket: join(shared, PROXY_SOCKET),
      stop: async () => {
        server.close();
        await stop();
      },
    };
  }
  await stop();
  throw new Error(`The container with the browsers did not start:\n${output.join("\n")}`);
}
