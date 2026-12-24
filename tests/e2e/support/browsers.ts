import { spawn } from "node:child_process";
import { randomBytes } from "node:crypto";
import { once } from "node:events";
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

/** Every account of this machine can read the arguments of a process, so Playwright gets the path inside it. */
const RUN_SERVER = `
  const path = "/" + process.env.SECRET_PATH;
  process.argv.push("cli.js", "run-server", "--host", "127.0.0.1", "--port", "0", "--path", path);
  require("./node_modules/@playwright/test/cli.js");`;

/** Ends with its standard input, so it also ends when the test run is killed. */
const SERVE = `
node -e '${RUN_SERVER}' &
cat > /dev/null
kill $!`;

export interface Browsers {
  readonly endpoint: string;
  readonly stop: () => Promise<void>;
}

/** The container shares the network of this machine, so a page has the same address inside and outside. */
export async function startBrowsers(): Promise<Browsers> {
  const secretPath = randomBytes(16).toString("hex");
  const options = [
    ["--name", `devboard-browsers-${randomBytes(4).toString("hex")}`],
    ["--network", "host"],
    ["--platform", "linux/amd64"],
    ["--user", "pwuser"],
    ["--cap-drop", "ALL"],
    ["--security-opt", "no-new-privileges"],
    ["--shm-size", "1g"],
    ["--workdir", "/work"],
    ["--volume", `${PACKAGES}:/work/node_modules:ro`],
    ["--env", "SECRET_PATH"],
  ].flat();
  const child = spawn(
    "docker",
    ["run", "--rm", "--init", "--interactive", ...options, IMAGE, "sh", "-c", SERVE],
    {
      // Otherwise Ctrl+C reaches the client of Docker before the test run has ended.
      detached: true,
      env: { ...process.env, SECRET_PATH: secretPath },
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
    const port = /ws:\/\/127\.0\.0\.1:(\d+)\//.exec(line)?.[1];
    if (!port) continue;
    // Otherwise the container stops as soon as nobody has read its next lines.
    child.stdout.resume();
    return { endpoint: `ws://127.0.0.1:${port}/${secretPath}`, stop };
  }
  await stop();
  throw new Error(`The container with the browsers did not start:\n${output.join("\n")}`);
}
