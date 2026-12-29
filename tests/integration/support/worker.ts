import { spawn } from "node:child_process";
import { generateKeyPairSync, randomBytes } from "node:crypto";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { onTestFinished, vi, type Mock } from "vitest";
import { scripts } from "@/package.json";
import { readConfig } from "@/platform/config";
import { openDatabase } from "@/platform/db";
import { connectionOptions } from "@/platform/db/address";
import { createLogger } from "@/platform/logging";
import { watchOutput } from "@/tests/helpers/child-output";
import type { Clock } from "@/worker/context";
import { runWorker } from "@/worker/run";

const ROOT = resolve(import.meta.dirname, "../../..");
const { privateKey } = generateKeyPairSync("rsa", { modulusLength: 2048 });
export const PLAIN_KEY = privateKey.export({ type: "pkcs8", format: "pem" }).toString();

/** The settings of a worker in the environment `test`. */
export function workerSettings(databaseUrl: string, keyFile: string) {
  return {
    DEVBOARD_ENV: "test",
    APP_URL: "http://localhost:3000",
    DATABASE_URL: databaseUrl,
    OWNER_GITHUB_ID: "1000001",
    GITHUB_APP_ID: "2000002",
    GITHUB_APP_SLUG: "octo-app",
    GITHUB_CLIENT_ID: "Iv1.octo",
    GITHUB_APP_KEY_SEALED_FILE: keyFile,
    APP_ENCRYPTION_KEY: randomBytes(32).toString("base64"),
  };
}

type OnFinished = (work: () => void | Promise<void>) => void;

/** A file in a folder of its own, which goes when the test ends. */
export function temporaryFile(content: string, onFinished: OnFinished = onTestFinished): string {
  const folder = mkdtempSync(join(tmpdir(), "devboard-worker-"));
  onFinished(() => rmSync(folder, { recursive: true }));
  const path = join(folder, "key");
  writeFileSync(path, content, { mode: 0o600 });
  return path;
}

interface Waiter {
  readonly ms: number;
  readonly due: number;
  readonly end: () => void;
}

/** A clock that stands still until the test moves it. */
export function manualClock() {
  let now = 0;
  const waiters = new Set<Waiter>();
  const begun: number[] = [];
  const clock: Clock = {
    now: () => now,
    wait: (ms, signal) =>
      new Promise((resolve, reject) => {
        const abort = () => {
          waiters.delete(waiter);
          reject(new DOMException("aborted", "AbortError"));
        };
        const end = () => {
          waiters.delete(waiter);
          signal.removeEventListener("abort", abort);
          resolve();
        };
        const waiter: Waiter = { ms, due: now + ms, end };
        if (signal.aborted) return abort();
        waiters.add(waiter);
        begun.push(ms);
        signal.addEventListener("abort", abort, { once: true });
      }),
  };
  return {
    clock,
    advance: (ms: number): void => {
      now += ms;
      for (const waiter of [...waiters]) if (waiter.due <= now) waiter.end();
    },
    /** Ends when the code under test waits for this time. */
    reached: (ms: number) =>
      vi.waitUntil(() => [...waiters].some((waiter) => waiter.ms === ms), { timeout: 60_000 }),
    /** How often the code under test has begun to wait for this time, with the waits that have ended. */
    begun: (ms: number) => begun.filter((time) => time === ms).length,
  };
}

/** Of the lock: the time between two questions, and also the limit for the answer to one. */
const LOCK_WAIT_MS = 5_000;

/**
 * Ends when so many questions of the lock have their answer, the one that took the lock among them, or when
 * the lock is lost. Each question waits for its limit, and only after its answer for the next question. Both
 * take 5 seconds, so `reached` cannot say which of them runs. A clock that moves on before the answer ends
 * the limit, and the lock counts as lost.
 */
export const lockAnswered = (
  { begun }: Pick<ReturnType<typeof manualClock>, "begun">,
  questions: number,
  onLost: Mock,
) =>
  vi.waitUntil(() => begun(LOCK_WAIT_MS) >= 2 * questions || onLost.mock.calls.length > 0, {
    timeout: 60_000,
  });

interface InProcess {
  readonly databaseUrl: string;
  /** Another address for the lock, so that only one of the two connections can fail. */
  readonly lockUrl?: string;
}

/** The worker without its entry point, with a clock that the test moves. It ends with the test. */
export function runInProcess({ databaseUrl, lockUrl = databaseUrl }: InProcess) {
  const time = manualClock();
  const lines: Record<string, unknown>[] = [];
  const log = createLogger((line) => lines.push(JSON.parse(line) as Record<string, unknown>));
  const config = readConfig("worker", workerSettings(databaseUrl, temporaryFile(PLAIN_KEY)));
  const stopping = new AbortController();
  const exit = vi.fn<(code: number) => void>();
  const database = openDatabase("worker", config);
  const ended = runWorker({
    config,
    appKey: privateKey,
    database,
    lockConnection: connectionOptions("worker", "test", lockUrl),
    signal: stopping.signal,
    exit,
    clock: time.clock,
    log,
    healthPort: 0,
  });
  onTestFinished(async () => {
    stopping.abort();
    await ended;
    // After a failed start the process would be gone, and its pool with it.
    if (!database.$client.ending) await database.$client.end();
  });

  const said = (message: string) =>
    vi.waitFor(
      () => {
        const line = lines.find(({ msg }) => msg === message);
        if (!line) throw new Error(`Not logged: ${message}. Logged: ${JSON.stringify(lines)}`);
        return line;
      },
      { timeout: 60_000, interval: 20 },
    );
  return {
    ...time,
    lines,
    said,
    exit,
    ended,
    database,
    stop: () => stopping.abort(),
    askHealth: async () => {
      const { port } = await said("the health server listens");
      const answer = await fetch(`http://127.0.0.1:${String(port)}/healthz`);
      return { status: answer.status, body: (await answer.json()) as unknown };
    },
  };
}

/** The real port is fixed, and several workers and test files share this machine. */
const ANY_PORT = `
  import { Server } from "node:net";
  const { listen } = Server.prototype;
  Server.prototype.listen = function (options, ...rest) {
    return listen.call(this, options?.port === 9464 ? { ...options, port: 0 } : options, ...rest);
  };`;

interface RealWorker {
  /** The folder with the bundle of `pnpm build:worker`. */
  readonly bundle: string;
  readonly settings: Record<string, string>;
  /** JavaScript that runs in the process before the entry point. */
  readonly before?: string;
  readonly onFinished?: OnFinished;
}

/** The flags of `pnpm start:worker`, without its `node` and its file. */
const FLAGS = scripts["start:worker"].split(" ").slice(1, -1);

/** The entry point as `pnpm start:worker` runs it, but on any free port. */
export function startReal({ bundle, settings, before = "", onFinished }: RealWorker) {
  const preload = `data:text/javascript,${encodeURIComponent(ANY_PORT + before)}`;
  const child = spawn(process.execPath, [...FLAGS, "--import", preload, join(bundle, "main.js")], {
    cwd: ROOT,
    env: { PATH: process.env.PATH ?? "", NODE_ENV: "production", ...settings },
  });
  const watched = watchOutput(child);
  (onFinished ?? onTestFinished)(async () => {
    child.kill("SIGKILL");
    await watched.exited;
  });

  const lines = (output: string) =>
    output
      .split("\n")
      .slice(0, -1)
      .filter((line) => line.startsWith("{"))
      .map((line) => JSON.parse(line) as Record<string, unknown>);
  /** The line with this message, as soon as it is printed. */
  const said = (message: string) =>
    watched.until((output) => lines(output).find(({ msg }) => msg === message));
  return {
    ...watched,
    child,
    said,
    timeOf: async (message: string) => Date.parse(String((await said(message)).time)),
    askHealth: async () => {
      const { port } = await said("the health server listens");
      const answer = await fetch(`http://127.0.0.1:${String(port)}/healthz`);
      return { status: answer.status, body: (await answer.json()) as unknown };
    },
  };
}
