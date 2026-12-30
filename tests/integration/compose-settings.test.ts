import { execFile } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { promisify } from "node:util";
import { describe, expect, onTestFinished, test } from "vitest";

const ROOT = resolve(import.meta.dirname, "../..");
const WITH_PROXY = ["compose.yaml"];
const WITHOUT_PROXY = ["compose.yaml", "ops/compose/no-proxy.yaml"];

/** `TRUSTED_PROXY_HOPS` as `web` gets it, with this `.env` and nothing of the shell. Starts no container. */
async function trustedHops(files: readonly string[], env: string): Promise<unknown> {
  const folder = mkdtempSync(join(tmpdir(), "devboard-compose-"));
  onTestFinished(() => rmSync(folder, { recursive: true, force: true }));
  const envFile = join(folder, "env");
  writeFileSync(envFile, env);
  const { stdout } = await promisify(execFile)(
    "docker",
    [
      "compose",
      "--env-file",
      envFile,
      ...files.flatMap((file) => ["--file", file]),
      "config",
      "--format",
      "json",
    ],
    { cwd: ROOT, env: { NODE_ENV: "test", PATH: process.env.PATH, HOME: process.env.HOME } },
  );
  const { services } = JSON.parse(stdout) as {
    services: { web: { environment: Record<string, unknown> } };
  };
  return services.web.environment.TRUSTED_PROXY_HOPS;
}

describe("the trusted proxies of web", () => {
  test.each([
    ["is missing", ""],
    ["is empty", "TRUSTED_PROXY_HOPS=\n"],
  ])(
    "behind Caddy it is one when the line in .env %s, so clients share no limit",
    async (_, env) => {
      expect(await trustedHops(WITH_PROXY, env)).toBe("1");
    },
  );

  test("a chain of proxies in front of Caddy can still be set", async () => {
    expect(await trustedHops(WITH_PROXY, "TRUSTED_PROXY_HOPS=2\n")).toBe("2");
  });

  test.each([
    ["without the line in .env", ""],
    ["with the line of .env.example", "TRUSTED_PROXY_HOPS=1\n"],
  ])("without Caddy it is none %s, so nobody can forge an address", async (_, env) => {
    expect(await trustedHops(WITHOUT_PROXY, env)).toBe("0");
  });
});
