import { build } from "esbuild";
import { fileURLToPath } from "node:url";
import { afterAll, beforeAll, expect, test } from "vitest";
import { Stack, STACK_HOOK_MS } from "./support/stack";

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
  import { LIMITS, renderInThread } from "@/platform/markdown/thread";
  const file = { owner: "octo", repo: "app", ref: "main", path: "README.md" };
  const patient = { ...LIMITS, timeMs: ${PATIENT_MS} };
  const slow = "> ".repeat(500_000);
  const read = (pid: string, name: string) => {
    try { return readFileSync("/proc/" + pid + "/" + name, "utf8"); } catch { return ""; }
  };
  const parses = () => readdirSync("/proc").filter((pid) =>
    /^\\d+$/.test(pid) && read(pid, "cmdline").includes("dist/worker/render.worker.js"));
  const pause = (ms: number) => new Promise((done) => setTimeout(done, ms));
  /** Its processor time in ticks of 10 ms. */
  const ticks = (pid: string) => {
    const fields = read(pid, "stat").split(") ")[1]?.split(" ") ?? [];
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
    const ended = renderInThread(slow, file);
    const isOwnProcess = (await busy()) !== "no process";
    print({
      isReadOnly,
      isOwnProcess,
      user: process.getuid?.(),
      ended: await ended,
      memory: await renderInThread("- a\\n".repeat(250_000), file, { ...patient, memoryMb: 32 }),
      shown: await renderInThread("*hi*", file, patient),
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
    const result = renderInThread(slow, file);
    const pid = await busy();
    print({
      ownSecret: Boolean(process.env.DATABASE_URL),
      variables: read(pid, "environ"),
      command: read(pid, "cmdline").split("\\0").slice(1, -1),
      result: await result,
    });
  `);
  expect(seen).toEqual({
    ownSecret: true,
    variables: "",
    command: ["--max-old-space-size=512", "/app/dist/worker/render.worker.js"],
    result: { ok: false, code: "too_slow" },
  });
});

test("a parse does not outlive the process that started it", async () => {
  const child = await inWorker(`
    void renderInThread(slow, file, patient);
    const pid = await busy();
    process.stdout.write(JSON.stringify(pid), () => process.kill(process.pid, "SIGKILL"));
  `).catch((error: unknown) => String(error));
  // Docker reports the kill as 137, after what the program printed.
  expect(child).toMatch(/ended with 137:\n"\d+"/);

  const seen = await inWorker(`
    for (let tries = 0; parses().length > 0 && tries < 100; tries++) await pause(50);
    print(parses());
  `);
  expect(seen).toEqual([]);
});
