import { spawnSync } from "node:child_process";
import { generateKeyPairSync, randomBytes } from "node:crypto";
import {
  existsSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  statSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { Readable } from "node:stream";
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import { loadAppKey } from "@/platform/seal";

const PROCESS_TIMEOUT = 60_000;
const ROOT = resolve(import.meta.dirname, "../..");
const ENCRYPTION_KEY = randomBytes(32).toString("base64");
const { privateKey, publicKey } = generateKeyPairSync("rsa", { modulusLength: 2048 });
const PEM = privateKey.export({ type: "pkcs1", format: "pem" }).toString();
const PEM_LINES = PEM.trim().split("\n");
/** Part of the paths. The command does not print them. */
const MARKER = "marker-path";
const OUTPUT = `${MARKER}.key.sealed`;
const INPUT = `${MARKER}.pem`;

const startFolder = process.cwd();
let folder: string;

beforeEach(() => {
  folder = mkdtempSync(join(tmpdir(), "devboard-seal-key-"));
  process.chdir(folder);
  writeFileSync(INPUT, PEM);
  vi.stubEnv("DEVBOARD_ENV", "production");
  vi.stubEnv("APP_URL", "https://devboard.example.com");
  vi.stubEnv("APP_ENCRYPTION_KEY", ENCRYPTION_KEY);
});
afterEach(() => {
  process.exitCode = undefined;
  process.chdir(startFolder);
  rmSync(folder, { recursive: true, force: true });
});

/** Runs the command in this process, so that its coverage is measured. */
async function run(...args: string[]) {
  let output = "";
  const keep = (chunk: unknown) => {
    output += String(chunk);
    return true;
  };
  vi.spyOn(process.stdout, "write").mockImplementation(keep);
  vi.spyOn(process.stderr, "write").mockImplementation(keep);
  vi.spyOn(process, "argv", "get").mockReturnValue(["node", "seal-key.ts", ...args]);
  vi.resetModules();
  await import("./seal-key");
  expectNothingSecret(output);
  return { output, exitCode: process.exitCode ?? 0 };
}

function expectNothingSecret(output: string) {
  for (const secret of [ENCRYPTION_KEY, MARKER, ...PEM_LINES]) expect(output).not.toContain(secret);
}

function expectSealed() {
  const key = loadAppKey({
    appKey: { form: "sealed", path: OUTPUT },
    encryptionKey: ENCRYPTION_KEY,
  });
  expect(key.equals(privateKey)).toBe(true);
}

const stdin = (stream: Readable, isTTY: boolean) =>
  vi
    .spyOn(process, "stdin", "get")
    .mockReturnValue(Object.assign(stream, { isTTY }) as unknown as typeof process.stdin);

describe("seals", () => {
  test("a key file, and says how to remove the plain key", async () => {
    const { output, exitCode } = await run(INPUT, OUTPUT);
    expect(exitCode).toBe(0);
    expectSealed();
    expect(statSync(OUTPUT).mode & 0o777).toBe(0o600);
    expect(output).toContain("GITHUB_APP_KEY_SEALED_FILE");
    expect(output).toMatch(/delete the plain key/i);
    // The command does not remove a file of the user.
    expect(readFileSync(INPUT, "utf8")).toBe(PEM);
  });

  test("a key from standard input", async () => {
    stdin(Readable.from([Buffer.from(PEM)]), false);
    expect((await run("-", OUTPUT)).exitCode).toBe(0);
    expectSealed();
  });

  test("with the settings of .env", async () => {
    vi.stubEnv("APP_ENCRYPTION_KEY", undefined);
    writeFileSync(".env", `APP_ENCRYPTION_KEY=${ENCRYPTION_KEY}\n`);
    expect((await run(INPUT, OUTPUT)).exitCode).toBe(0);
    expectSealed();
  });
});

describe("refuses", () => {
  test.each([
    ["no arguments", []],
    ["no output file", [INPUT]],
    ["the key itself as an argument", [PEM]],
    ["more than two arguments", [INPUT, OUTPUT, PEM]],
  ])("%s", async (_name, args) => {
    const { output, exitCode } = await run(...args);
    expect(exitCode).toBe(1);
    expect(output).toContain("Usage: pnpm github:seal-key");
    expect(existsSync(OUTPUT)).toBe(false);
  });

  test("a terminal as standard input, because it shows a pasted key", async () => {
    stdin(Readable.from([PEM]), true);
    const { output, exitCode } = await run("-", OUTPUT);
    expect(exitCode).toBe(1);
    expect(output).toContain("terminal");
    expect(existsSync(OUTPUT)).toBe(false);
  });

  test("an input that is no private RSA key", async () => {
    writeFileSync(INPUT, publicKey.export({ type: "spki", format: "pem" }));
    const { output, exitCode } = await run(INPUT, OUTPUT);
    expect(exitCode).toBe(1);
    expect(output).toContain("private RSA key");
    expect(existsSync(OUTPUT)).toBe(false);
  });

  test("an input that cannot be read", async () => {
    const { output, exitCode } = await run(`${MARKER}-gone`, OUTPUT);
    expect(exitCode).toBe(1);
    expect(output).toContain("ENOENT");
  });

  test("an output file that exists, and leaves it as it is", async () => {
    writeFileSync(OUTPUT, "keep");
    const { output, exitCode } = await run(INPUT, OUTPUT);
    expect(exitCode).toBe(1);
    expect(output).toContain("EEXIST");
    expect(readFileSync(OUTPUT, "utf8")).toBe("keep");
  });

  test("to tell the user to delete the plain key when the new file does not open", async () => {
    const umask = process.umask(0o777);
    try {
      const { output, exitCode } = await run(INPUT, OUTPUT);
      expect(exitCode).toBe(1);
      expect(output).toContain("GITHUB_APP_KEY_SEALED_FILE names a file that cannot be read");
      expect(output).not.toMatch(/delete the plain key/i);
      // No broken file blocks the next run.
      expect(readdirSync(".")).toEqual([INPUT]);
    } finally {
      process.umask(umask);
    }
  });

  test("a wrong APP_ENCRYPTION_KEY, by its name", async () => {
    vi.stubEnv("APP_ENCRYPTION_KEY", `${MARKER}-short`);
    const { output, exitCode } = await run(INPUT, OUTPUT);
    expect(exitCode).toBe(1);
    expect(output).toContain("APP_ENCRYPTION_KEY");
    expect(existsSync(OUTPUT)).toBe(false);
  });

  test("an unexpected failure without its message", async () => {
    stdin(
      new Readable({
        read() {
          this.destroy(new Error(PEM));
        },
      }),
      false,
    );
    const { output, exitCode } = await run("-", OUTPUT);
    expect(exitCode).toBe(1);
    expect(output).toContain("unexpected");
  });
});

test(
  "runs as a process, with the key on standard input only",
  () => {
    const { status, stdout, stderr } = spawnSync(
      join(ROOT, "node_modules/.bin/tsx"),
      [
        `--tsconfig=${join(ROOT, "tsconfig.json")}`,
        "--conditions=react-server",
        join(ROOT, "tools/github-app/seal-key.ts"),
        "-",
        OUTPUT,
      ],
      { input: PEM, encoding: "utf8" },
    );
    expect(stderr).toBe("");
    expect(status).toBe(0);
    expectNothingSecret(stdout);
    expectSealed();
  },
  PROCESS_TIMEOUT,
);
