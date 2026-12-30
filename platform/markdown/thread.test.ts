import { getEventListeners } from "node:events";
import type * as Processes from "node:child_process";
import { randomUUID } from "node:crypto";
import {
  closeSync,
  mkdirSync,
  mkdtempSync,
  openSync,
  readFileSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { afterAll, beforeEach, describe, expect, onTestFinished, test, vi } from "vitest";
import {
  LIMITS,
  MAX_ANSWER_BYTES,
  MAX_HTML_BYTES,
  processSeconds,
  renderInProcess,
  childFile,
} from "./thread";

const children = vi.hoisted((): Processes.ChildProcess[] => []);
/** Stands in for the shell when a test needs a system that gives no process. */
const shell = vi.hoisted(() => ({ missing: false }));
vi.mock("node:child_process", async (importOriginal) => {
  const original = await importOriginal<typeof Processes>();
  const spawn = (command: string, args: string[], options: Processes.SpawnOptions) => {
    const child = original.spawn(shell.missing ? "/missing" : command, args, options);
    children.push(child);
    return child;
  };
  return { ...original, spawn };
});

const FILE = { owner: "octo", repo: "app", ref: "main", path: "README.md" };
const FAILED = { ok: false, code: "failed" };
const HI = { ok: true, html: "<p><em>hi</em></p>" };
const SECOND = 1_000;
/** Ends what hangs. A busy machine needs some of it for the start of a process alone. */
const PATIENT = { timeMs: 60 * SECOND, memoryMb: 512 };
const SMALL = { ...PATIENT, memoryMb: 32 };
const folder = mkdtempSync(join(tmpdir(), "devboard-markdown-child-"));
afterAll(() => rmSync(folder, { recursive: true, force: true }));
beforeEach(() => void children.splice(0));

/** A child that runs `code` in place of the parser. */
function running(code: string) {
  const path = join(folder, `${randomUUID()}.mjs`);
  writeFileSync(path, code);
  return { url: pathToFileURL(path), execArgv: [] };
}
const answering = (text: string) => running(`process.stdout.write(${JSON.stringify(text)});`);
const ENDLESS_LIST = "const all = []; for (;;) all.push(1.5);";
const ANSWER = "const answer = (html) => process.stdout.write(JSON.stringify({ ok: true, html }));";

/** How the last child ended. It has ended already when the caller gets its result. */
const end = () => {
  const { exitCode, signalCode } = children.at(-1) ?? {};
  return { exitCode, signalCode };
};
/** What the last child answered as its HTML, read as JSON. */
const told = (result: Awaited<ReturnType<typeof renderInProcess>>): unknown =>
  JSON.parse(result.ok ? result.html : "null");

describe("the parse process", () => {
  test("renders in a process of its own, which has ended when the result is there", async () => {
    expect(await renderInProcess("*hi*", FILE, PATIENT)).toEqual(HI);
    expect(children).toHaveLength(1);
    expect(end()).toEqual({ exitCode: 0, signalCode: null });
  });

  test("leaves nothing on the signal of the job, which can have many documents", async () => {
    const { signal } = new AbortController();
    await renderInProcess("", FILE, { ...PATIENT, signal }, running(`${ANSWER} answer("[]");`));
    expect(getEventListeners(signal, "abort")).toEqual([]);
  });

  test("the signal of the job kills it, and it has ended when the caller hears of it", async () => {
    const job = new AbortController();
    const reason = new Error("The job is over");
    const result = renderInProcess(
      "",
      FILE,
      { ...PATIENT, signal: job.signal },
      running("setInterval(() => {}, 1_000);"),
    );
    job.abort(reason);
    await expect(result).rejects.toBe(reason);
    expect(end()).toEqual({ exitCode: null, signalCode: "SIGKILL" });
  });

  test("has the approved limits", () => {
    expect(LIMITS).toEqual({ timeMs: 5_000, memoryMb: 512 });
  });

  test("the heap limit is the one of the limits", async () => {
    const script = running(
      `${ANSWER} import v8 from "node:v8"; answer(String(v8.getHeapStatistics().heap_size_limit));`,
    );
    const [small, large] = [
      told(await renderInProcess("", FILE, { ...PATIENT, memoryMb: 100 }, script)),
      told(await renderInProcess("", FILE, PATIENT, script)),
    ] as [number, number];
    // V8 adds the same space for young objects to both.
    expect(large - small).toBe(412 * 1_024 * 1_024);
  });

  test("the child gets no environment variables", async () => {
    vi.stubEnv("DATABASE_URL", "marker");
    vi.stubEnv("NODE_OPTIONS", "--no-warnings");
    // Node itself hands this one to each child while the coverage is measured.
    vi.stubEnv("NODE_V8_COVERAGE", undefined);
    const script = running(`${ANSWER} answer(JSON.stringify(Object.keys(process.env)));`);
    expect(told(await renderInProcess("", FILE, PATIENT, script))).toEqual([]);
  });

  test("the child gets the source and the file on its input", async () => {
    const script = running(
      `${ANSWER} import { text } from "node:stream/consumers"; answer(await text(process.stdin));`,
    );
    const result = await renderInProcess("é \ud800", FILE, PATIENT, script);
    expect(told(result)).toEqual({ markdown: "é \ud800", file: FILE });
  });

  test("the child gets none of the open files of this process", async () => {
    const marker = join(folder, "marker-open");
    const open = openSync(marker, "w");
    const script = running(
      `${ANSWER} import { readdirSync, readlinkSync } from "node:fs";
       const files = readdirSync("/proc/self/fd").map((fd) => {
         try { return [fd, readlinkSync("/proc/self/fd/" + fd)]; } catch { return [fd, "closed"]; }
       });
       answer(JSON.stringify(files));`,
    );
    const files = told(await renderInProcess("", FILE, PATIENT, script)) as [string, string][];
    closeSync(open);
    const kinds = Object.fromEntries(files.map(([fd, file]) => [fd, file.replace(/:.*/, "")]));
    expect(kinds).toMatchObject({ 0: "socket", 1: "socket", 2: "/dev/null", 3: "socket" });
    // The rest is what Node opens for itself.
    expect(files.filter(([, file]) => file.startsWith("socket"))).toHaveLength(3);
    expect(files.map(([, file]) => file)).not.toContain(marker);
  });

  test("a signal for the group of this process, such as Ctrl+C, does not reach the child", async () => {
    const script = running(
      `${ANSWER} import { readFileSync } from "node:fs";
       const group = readFileSync("/proc/self/stat", "utf8").split(") ")[1].split(" ")[2];
       answer(JSON.stringify(Number(group) === process.pid));`,
    );
    expect(told(await renderInProcess("", FILE, PATIENT, script))).toBe(true);
  });
});

describe("the answer", () => {
  test.each([
    ["nothing", ""],
    ["no JSON", "<p>a</p>"],
    ["half of an answer", '{"ok":true,"html":"<p>'],
    ["two answers", '{"ok":true,"html":""}{"ok":true,"html":""}'],
    ["null", "null"],
    ["a text", '"<p>a</p>"'],
    ["no fields", "{}"],
    ["HTML that is no text", '{"ok":true,"html":{"toString":1}}'],
    ["no HTML", '{"ok":true,"code":"failed"}'],
    ["an unknown code", '{"ok":false,"code":"marker"}'],
    ["no code", '{"ok":false,"html":"<p>a</p>"}'],
    ["another kind of failure", '{"ok":0,"code":"too_slow"}'],
    ["another kind of success", '{"ok":1,"html":"<p>a</p>"}'],
  ])("of another shape is no result: %s", async (_name, text) => {
    expect(await renderInProcess("", FILE, PATIENT, answering(text))).toEqual(FAILED);
    expect(end()).toEqual({ exitCode: 0, signalCode: null });
  });

  test("only the known fields are passed on", async () => {
    for (const result of [
      { ok: true, html: "<p>é</p>" },
      { ok: false, code: "too_large" },
    ]) {
      const script = answering(JSON.stringify({ ...result, more: "marker" }));
      expect(await renderInProcess("", FILE, PATIENT, script)).toEqual(result);
    }
  });

  test("does not count when the child fails after it", async () => {
    const script = running(`${ANSWER} answer("<p>a</p>"); process.exitCode = 1;`);
    expect(await renderInProcess("", FILE, PATIENT, script)).toEqual(FAILED);
  });

  test("has room for the largest HTML, also when JSON needs six bytes for each of its own", () => {
    const html = "\u0001".repeat(1_000);
    const perByte = (JSON.stringify(html).length - 2) / html.length;
    const rest = JSON.stringify({ ok: true, html: "" }).length;
    expect(MAX_ANSWER_BYTES).toBeGreaterThanOrEqual(perByte * MAX_HTML_BYTES + rest);
    expect(MAX_ANSWER_BYTES).toBeLessThan(32 * 1_024 * 1_024);
  });

  test("larger than a pipe, in several parts that cut characters, arrives exactly", async () => {
    const text = "aé€😀".repeat(30_000);
    const script = running(
      `const { stdout } = process;
       const bytes = Buffer.from(JSON.stringify({ ok: true, html: "aé€😀".repeat(30_000) }));
       // No number of bytes that a character or the repeated text has.
       for (let at = 0; at < bytes.length; at += 9_973) {
         await new Promise((done) => stdout.write(bytes.subarray(at, at + 9_973), done));
         await new Promise((done) => setTimeout(done, 1));
       }`,
    );
    const result = await renderInProcess("", FILE, PATIENT, script);
    expect(Buffer.byteLength(text)).toBeGreaterThan(4 * 65_536);
    // Not `toEqual`, which would print all of it.
    expect(result.ok && result.html === text).toBe(true);
  });

  test("with HTML over the limit is a failure, and with exactly the limit it is none", async () => {
    // Two bytes for each "é", so a count of characters would let both through.
    const ofBytes = (bytes: number) =>
      running(`${ANSWER} answer("a".repeat(${bytes % 2}) + "é".repeat(${Math.floor(bytes / 2)}));`);
    const least = await renderInProcess("", FILE, PATIENT, ofBytes(MAX_HTML_BYTES));
    expect(least.ok && Buffer.byteLength(least.html)).toBe(MAX_HTML_BYTES);
    expect(await renderInProcess("", FILE, PATIENT, ofBytes(MAX_HTML_BYTES + 1))).toEqual(FAILED);
  });

  test("a child that floods its output is ended, and little of it is kept", async () => {
    const script = running(
      `const part = Buffer.alloc(65_536, 32);
       const more = () => { while (process.stdout.write(part)); process.stdout.once("drain", more); };
       more();`,
    );
    const before = process.memoryUsage.rss();
    expect(await renderInProcess("", FILE, PATIENT, script)).toEqual(FAILED);
    expect(end()).toEqual({ exitCode: null, signalCode: "SIGKILL" });
    expect(process.memoryUsage.rss() - before).toBeLessThan(5 * MAX_ANSWER_BYTES);
  });
});

describe("a child that fails", () => {
  test("one endless list ends the child, and the caller gets a code", async () => {
    expect(await renderInProcess("", FILE, SMALL, running(ENDLESS_LIST))).toEqual(FAILED);
    expect(end()).toEqual({ exitCode: null, signalCode: "SIGABRT" });
  });

  test("a Markdown list that needs more memory than allowed ends the child too", async () => {
    expect(await renderInProcess("- a\n".repeat(250_000), FILE, SMALL)).toEqual(FAILED);
    expect(end()).toEqual({ exitCode: null, signalCode: "SIGABRT" });
  });

  test("a parse over 5 s is ended with SIGKILL", async () => {
    const start = performance.now();
    // It ignores every signal that a process can ignore.
    const script = running(
      `for (const name of ["SIGTERM", "SIGINT", "SIGHUP"]) process.on(name, () => {}); for (;;);`,
    );
    expect(await renderInProcess("", FILE, LIMITS, script)).toEqual({
      ok: false,
      code: "too_slow",
    });
    expect(performance.now() - start).toBeGreaterThanOrEqual(5 * SECOND - 10);
    expect(end()).toEqual({ exitCode: null, signalCode: "SIGKILL" });
  });

  test("a child that answers and does not end is ended at the time limit", async () => {
    const script = running(`${ANSWER} answer(""); setInterval(() => {}, 1_000);`);
    const result = await renderInProcess("", FILE, { ...PATIENT, timeMs: SECOND }, script);
    expect(result).toEqual({ ok: false, code: "too_slow" });
    expect(end()).toEqual({ exitCode: null, signalCode: "SIGKILL" });
  });

  test("a pipe that something else still holds is closed at the end", async () => {
    const script = running(
      `import { spawn } from "node:child_process";
       spawn("/bin/sleep", ["10"], { stdio: ["ignore", "inherit", "ignore"], detached: true });
       setInterval(() => {}, 1_000);`,
    );
    await renderInProcess("", FILE, { ...PATIENT, timeMs: 2 * SECOND }, script);
    expect(children.at(-1)?.stdout?.destroyed).toBe(true);
  });

  test("the next parse works", async () => {
    expect(await renderInProcess("", FILE, SMALL, running(ENDLESS_LIST))).toEqual(FAILED);
    expect(await renderInProcess("*hi*", FILE, PATIENT)).toEqual(HI);
    expect(children.map(({ signalCode }) => signalCode)).toEqual(["SIGABRT", null]);
  });

  test.each([
    ["throws", 'throw new Error("marker-content");'],
    ["ends itself", "process.exit(1);"],
    ["ends itself with a signal", 'process.kill(process.pid, "SIGTERM");'],
    ["closes its input at once", 'import { closeSync } from "node:fs"; closeSync(0);'],
    ["does not exist", undefined],
  ])("one that %s gives only a code", async (_name, code) => {
    const script =
      code === undefined
        ? { url: new URL("./missing.js", import.meta.url), execArgv: [] }
        : running(code);
    // Larger than the buffer of a pipe, so writing it fails when nobody reads it.
    expect(await renderInProcess("a".repeat(1_000_000), FILE, PATIENT, script)).toEqual(FAILED);
  });

  test("a process that cannot start gives a code", async () => {
    shell.missing = true;
    onTestFinished(() => void (shell.missing = false));
    expect(await renderInProcess("", FILE, PATIENT)).toEqual({ ...FAILED, isUntried: true });
    expect(children.at(-1)?.pid).toBeUndefined();
  });

  test("so does one for which Node throws at once", async () => {
    // Too little memory for a new process is such a case.
    const script = { url: new URL("./missing.js", import.meta.url), execArgv: ["\0"] };
    expect(await renderInProcess("", FILE, PATIENT, script)).toEqual({
      ...FAILED,
      isUntried: true,
    });
    expect(children).toHaveLength(0);
  });
});

/** In a program of its own, because only its end shows what it wrote and what is left. */
describe("a program that parses", () => {
  const THREAD = JSON.stringify(new URL("./thread.ts", import.meta.url).href);
  async function program(code: string) {
    const { spawn } = await vi.importActual<typeof Processes>("node:child_process");
    const args = ["--import", "tsx", "--input-type=module", "--eval"];
    const source = `import { renderInProcess } from ${THREAD}; ${code}`;
    const running = spawn(process.execPath, [...args, source], { timeout: PATIENT.timeMs });
    const output = { stdout: "", stderr: "" };
    running.stdout.on("data", (text: Buffer) => (output.stdout += text.toString()));
    running.stderr.on("data", (text: Buffer) => (output.stderr += text.toString()));
    const ended = new Promise((done) => running.once("close", done));
    return { pid: running.pid ?? 0, output, ended, kill: () => running.kill("SIGKILL") };
  }

  test(
    "prints nothing of the child, and nothing keeps it running",
    async () => {
      const { url } = running(
        `${ANSWER} console.error("marker-err"); setTimeout(() => answer("done"), 200);`,
      );
      const { output, ended } = await program(`
        const script = { url: new URL(${JSON.stringify(url.href)}), execArgv: [] };
        const limits = { timeMs: ${10 * PATIENT.timeMs}, memoryMb: 512 };
        process.stdout.write(JSON.stringify(await renderInProcess("", {}, limits, script)));`);
      expect(await ended).toBe(0);
      expect(output).toEqual({ stdout: '{"ok":true,"html":"done"}', stderr: "" });
    },
    2 * PATIENT.timeMs,
  );

  /** Processor time in ticks of 10 ms, or `undefined` when the process is gone. */
  function ticksOf(pid: number): number | undefined {
    try {
      const fields = readFileSync(`/proc/${pid}/stat`, "utf8").split(") ")[1]?.split(" ") ?? [];
      // A process that ended and that nobody has asked about yet.
      return fields[0] === "Z" ? undefined : Number(fields[11]) + Number(fields[12]);
    } catch {
      return undefined;
    }
  }

  test.each([
    ["is killed", ""],
    ["ends by itself", "process.once('SIGUSR2', () => process.exit(0));"],
  ])(
    "leaves no parse behind when it %s",
    async (_name, onSignal) => {
      const parent = await program(`${onSignal}
        const limits = { timeMs: ${10 * PATIENT.timeMs}, memoryMb: 512 };
        await renderInProcess("> ".repeat(500_000), ${JSON.stringify(FILE)}, limits);`);
      const child = await vi.waitFor(() => {
        const pids = readFileSync(`/proc/${parent.pid}/task/${parent.pid}/children`, "utf8");
        const pid = Number(pids.trim().split(" ").at(-1));
        // Well after its start, so it is in the parse, which never yields.
        expect(ticksOf(pid)).toBeGreaterThan(200);
        return pid;
      }, PATIENT.timeMs);
      if (onSignal) process.kill(parent.pid, "SIGUSR2");
      else parent.kill();
      await parent.ended;
      try {
        await vi.waitFor(() => expect(ticksOf(child)).toBeUndefined(), 5 * SECOND);
      } finally {
        if (ticksOf(child) !== undefined) process.kill(child, "SIGKILL");
      }
    },
    3 * PATIENT.timeMs,
  );
});

describe("the bound for a parse that nobody ends", () => {
  test("is four seconds of processor time for each second of the limit", () => {
    expect(processSeconds(LIMITS.timeMs)).toBe(20);
    expect(processSeconds(1)).toBe(1);
  });

  test("ends the child without its parent, and counts as a failure", async () => {
    // The clock of this process never ends it here, and this child watches nothing.
    vi.spyOn(globalThis, "setTimeout").mockImplementationOnce(
      () => setImmediate(() => {}) as never,
    );
    const result = await renderInProcess(
      "",
      FILE,
      { ...PATIENT, timeMs: 500 },
      running("for (;;);"),
    );
    expect(result).toEqual(FAILED);
    expect(end()).toEqual({ exitCode: null, signalCode: "SIGKILL" });
  });
});

describe("the address of the child's file", () => {
  test("is beside the bundle in the build, and the child may read only what it loads", () => {
    expect(childFile("file:///my%20app/dist/worker/main.js")).toEqual({
      url: new URL("file:///my%20app/dist/worker/render.worker.js"),
      execArgv: [
        "--permission",
        "--allow-fs-read=/my app/dist/worker/*",
        "--allow-fs-read=/my app/node_modules/*",
        "--allow-fs-read=/my app/package.json",
      ],
    });
  });

  test("packages behind a link may be read under both names", () => {
    mkdirSync(join(folder, "real/node_modules"), { recursive: true });
    mkdirSync(join(folder, "linked"));
    symlinkSync(join(folder, "real/node_modules"), join(folder, "linked/node_modules"));
    const main = pathToFileURL(join(folder, "linked/dist/worker/main.js"));
    expect(childFile(main.href).execArgv).toEqual([
      "--permission",
      `--allow-fs-read=${folder}/linked/dist/worker/*`,
      `--allow-fs-read=${folder}/linked/node_modules/*`,
      `--allow-fs-read=${folder}/real/node_modules/*`,
      `--allow-fs-read=${folder}/linked/package.json`,
    ]);
  });

  test("with the permission model there is no pipe for a watcher, which could not run", async () => {
    const script = running(
      `${ANSWER} import { fstatSync } from "node:fs";
       const isOpen = (fd) => { try { return fstatSync(fd).isSocket(); } catch { return false; } };
       answer(JSON.stringify([isOpen(1), isOpen(3)]));`,
    );
    const allowed = `--allow-fs-read=${folder}/*`;
    const execArgv = ["--permission", allowed];
    const result = await renderInProcess("", FILE, PATIENT, { ...script, execArgv });
    expect(told(result)).toEqual([true, false]);
  });

  test("is the source in development, which tsx loads", () => {
    const { url, execArgv } = childFile(new URL("./thread.ts", import.meta.url).href);
    expect(fileURLToPath(url)).toMatch(/platform\/markdown\/render\.worker\.ts$/);
    expect(execArgv).toEqual(["--import", "tsx"]);
  });
});
