import { build } from "esbuild";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { afterAll, beforeAll, expect, test, vi } from "vitest";
import { docker, Stack, STACK_HOOK_MS } from "./support/stack";

const ROOT = fileURLToPath(new URL("../..", import.meta.url));
/** Ends what hangs, also when the machine is so busy that a process takes long to start. */
const PATIENT_MS = 60_000;
const FAILED = { ok: false, code: "failed" };
const HI = { ok: true, html: "<p><em>hi</em></p>" };

const stack = new Stack();
beforeAll(() => stack.start(), STACK_HOOK_MS);
afterAll(() => stack.remove(), STACK_HOOK_MS);

/** What each program below can use: the real parent side, and a look at the processes. */
const TOOLS = `
  import { readdirSync, readFileSync, writeFileSync } from "node:fs";
  import { LIMITS, renderInProcess, childFile } from "@/platform/markdown/thread";
  const file = { owner: "octo", repo: "app", ref: "main", path: "README.md" };
  const patient = { ...LIMITS, timeMs: ${PATIENT_MS} };
  const slow = "> ".repeat(500_000);
  const read = (pid: string, name: string) => {
    try { return readFileSync("/proc/" + pid + "/" + name, "utf8"); } catch { return undefined; }
  };
  const parses = () => readdirSync("/proc").filter((pid) =>
    /^\\d+$/.test(pid) && read(pid, "cmdline")?.includes("dist/worker/render.worker.js"));
  const pause = (ms: number) => new Promise((done) => setTimeout(done, ms));
  /** Its processor time in ticks of 10 ms. */
  const ticks = (pid: string) => {
    const fields = read(pid, "stat")?.split(") ")[1]?.split(" ") ?? [];
    return Number(fields[11]) + Number(fields[12]);
  };
  /** The process of the one parse that runs, some time after its start. */
  const busy = async () => {
    for (let tries = 0; tries < 1_000; tries++) {
      const [pid] = parses();
      if (pid && ticks(pid) > 50) return pid;
      await pause(20);
    }
    return "no process";
  };
  const print = (value: unknown) => process.stdout.write(JSON.stringify(value));
`;

/**
 * Runs `code` in the container of `worker`, with its user, limits and environment. The program is
 * compiled like `main.js` and believes to be in its place, so it uses the parser file of the image.
 */
async function inWorker(code: string): Promise<unknown> {
  const { outputFiles } = await build({
    stdin: { contents: TOOLS + code, resolveDir: ROOT, loader: "ts" },
    bundle: true,
    write: false,
    platform: "node",
    target: "node24",
    format: "esm",
    packages: "external",
    define: { "import.meta.url": JSON.stringify("file:///app/dist/worker/main.js") },
  });
  const output = await stack.exec("worker", ["node", "--input-type=module", "-"], {
    input: outputFiles[0]?.text ?? "",
  });
  return JSON.parse(output);
}

test("a parse and a parse that is ended both work in the read-only production image", async () => {
  const container = await stack.inspect("worker");
  expect(container.HostConfig.ReadonlyRootfs).toBe(true);
  expect(container.Config.User).toBe("node");

  const seen = await inWorker(`
    let isReadOnly = false;
    try { writeFileSync("/app/dist/worker/marker", ""); } catch { isReadOnly = true; }
    const ended = renderInProcess(slow, file);
    const isOwnProcess = (await busy()) !== "no process";
    print({
      isReadOnly,
      isOwnProcess,
      user: process.getuid?.(),
      ended: await ended,
      memory: await renderInProcess("- a\\n".repeat(250_000), file, { ...patient, memoryMb: 32 }),
      shown: await renderInProcess("*hi*", file, patient),
      left: parses(),
    });
  `);
  expect(seen).toEqual({
    isReadOnly: true,
    isOwnProcess: true,
    user: 1000,
    ended: { ok: false, code: "too_slow" },
    memory: FAILED,
    shown: HI,
    left: [],
  });
});

test("the child has no variable of a worker that has secrets", async () => {
  const seen = await inWorker(`
    const result = renderInProcess(slow, file);
    const pid = await busy();
    print({
      ownSecret: Boolean(process.env.DATABASE_URL),
      variables: read(pid, "environ"),
      command: read(pid, "cmdline")?.split("\\0").slice(1, -1),
      result: await result,
    });
  `);
  expect(seen).toEqual({
    ownSecret: true,
    variables: "",
    command: [
      "--max-old-space-size=512",
      "--permission",
      "--allow-fs-read=/app/dist/worker/*",
      "--allow-fs-read=/app/node_modules/*",
      "--allow-fs-read=/app/package.json",
      "/app/dist/worker/render.worker.js",
    ],
    result: { ok: false, code: "too_slow" },
  });
});

test("code in the child reaches no secret, writes nothing and starts nothing", async () => {
  // It runs in place of the parser, with the arguments of the real child.
  const reach = `
    import { execFileSync } from "node:child_process";
    import { readdirSync, readFileSync, writeFileSync } from "node:fs";
    import { Worker } from "node:worker_threads";
    const attempt = (action) => { try { action(); return "worked"; } catch (error) { return error.code; } };
    const html = JSON.stringify({
      parent: attempt(() => readFileSync("/proc/" + process.ppid + "/environ")),
      worker: attempt(() => readFileSync("/proc/1/environ")),
      secret: attempt(() => readFileSync("/run/secrets/github_app_key")),
      secrets: attempt(() => readdirSync("/run/secrets")),
      writing: attempt(() => writeFileSync("/tmp/marker", "")),
      process: attempt(() => execFileSync("/bin/true")),
      thread: attempt(() => new Worker("", { eval: true })),
      addon: attempt(() => process.dlopen({ exports: {} }, "/app/dist/worker/marker.node")),
      own: attempt(() => readFileSync("/app/dist/worker/render.worker.js")),
    });
    process.stdout.write(JSON.stringify({ ok: true, html }), () => process.exit(0));
    await new Promise(() => {});`;
  const seen = await inWorker(`
    const attempt = (path: string) => {
      try { return readFileSync(path, "utf8").length > 0; } catch { return false; }
    };
    const { url, execArgv } = childFile(import.meta.url);
    const probe = "data:text/javascript," + encodeURIComponent(${JSON.stringify(reach)});
    const result = await renderInProcess("", file, patient, { url, execArgv: [...execArgv, "--import", probe] });
    writeFileSync("/tmp/marker-parent", "");
    print({
      // The same is possible for the program that starts the child, so each refusal means something.
      parent: { environ: attempt("/proc/1/environ"), secret: attempt("/run/secrets/github_app_key") },
      child: result.ok ? JSON.parse(result.html) : result,
    });
  `);
  const denied = "ERR_ACCESS_DENIED";
  expect(seen).toEqual({
    parent: { environ: true, secret: true },
    child: {
      parent: denied,
      worker: denied,
      secret: denied,
      secrets: denied,
      writing: denied,
      process: denied,
      thread: denied,
      addon: "ERR_DLOPEN_DISABLED",
      own: "worked",
    },
  });
});

test("SIGUSR1 opens no inspector in the worker, and does not end it", async () => {
  const seen = await inWorker(`
    process.kill(1, "SIGUSR1");
    await pause(2_000);
    const ask = (port: number, path: string) =>
      fetch("http://127.0.0.1:" + port + path).then(({ status }) => status, () => "closed");
    print({
      command: read("1", "cmdline")?.split("\\0").slice(1, -1),
      inspector: await ask(9229, "/json/list"),
      isOpen: typeof (await ask(9464, "/healthz")) === "number",
    });
  `);
  expect(seen).toEqual({
    // The worker is process 1 itself. No other program stands between it and the system.
    command: [
      "--conditions=react-server",
      "--enable-source-maps",
      "--disable-sigusr1",
      "dist/worker/main.js",
    ],
    inspector: "closed",
    isOpen: true,
  });
});

test("the end of the worker ends a parse in its container", async () => {
  const container = (
    await docker(
      "ps",
      "--quiet",
      "--filter",
      `label=com.docker.compose.project=${stack.project}`,
      "--filter",
      "label=com.docker.compose.service=worker",
    )
  ).trim();
  // It has far more time than the test waits, and a process bound that the test does not reach.
  const parse = inWorker(
    `await renderInProcess(slow, file, { ...LIMITS, timeMs: 3_600_000 });`,
  ).then(
    () => "ended by itself",
    () => "ended from outside",
  );
  /** The process numbers of the computer, not of the container. */
  const running = async () => {
    const lines = (await docker("top", container, "-eo", "pid,args")).split("\n");
    return lines.filter((line) => line.includes("render.worker.js")).map((line) => parseInt(line));
  };
  const [pid = 0] = await vi.waitFor(
    async () => {
      const pids = await running();
      expect(pids).toHaveLength(1);
      return pids;
    },
    { timeout: PATIENT_MS, interval: 200 },
  );
  const commandOf = () => {
    try {
      return readFileSync(`/proc/${pid}/cmdline`, "utf8");
    } catch {
      return "gone";
    }
  };
  expect(commandOf()).toContain("render.worker.js");
  // Docker sends it to process 1 of the container, which is the worker, and to nothing else.
  await docker("kill", "--signal", "KILL", container);
  await vi.waitFor(() => expect(commandOf()).not.toContain("render.worker.js"), 10_000);
  expect(await parse).toBe("ended from outside");
});
