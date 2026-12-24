import { spawn } from "node:child_process";
import { randomBytes } from "node:crypto";
import fs from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { afterEach, beforeEach, expect, test } from "vitest";
import { watchOutput } from "../../tests/helpers/child-output";
import { ADDRESS, createApp, finish } from "../../tests/helpers/register-pages";
import { OWNER } from "../fake-github/app";
import { startFakeGithub, type FakeGithub } from "../fake-github/server";

/* What the command does is in register.test.ts. This is the real process. */

const PROCESS_TIMEOUT = 60_000;
const ROOT = resolve(import.meta.dirname, "../..");
const ENCRYPTION_KEY = randomBytes(32).toString("base64");

let base: string;
let fake: FakeGithub;

beforeEach(async () => {
  base = fs.realpathSync(fs.mkdtempSync(join(tmpdir(), "devboard-register-")));
  // The new folder must lie outside of the one in which the command runs.
  fs.mkdirSync(join(base, "devboard"));
  fake = await startFakeGithub();
});
afterEach(async () => {
  await fake.close();
  fs.rmSync(base, { recursive: true, force: true });
});

test(
  "runs as a process, without a secret in its arguments, and ends by itself",
  async () => {
    const target = join(base, "app");
    // A pipe that says it is a terminal. The rest is the real process.
    const terminal = "data:text/javascript,process.stdin.isTTY = true";
    const args = [
      join(ROOT, "node_modules/tsx/dist/cli.mjs"),
      `--tsconfig=${join(ROOT, "tsconfig.json")}`,
      "--import",
      terminal,
      "--conditions=react-server",
      join(ROOT, "tools/github-app/register.ts"),
      target,
    ];
    const child = spawn(process.execPath, args, {
      cwd: join(base, "devboard"),
      env: {
        ...process.env,
        DEVBOARD_ENV: "test",
        APP_URL: "http://localhost:3000",
        APP_ENCRYPTION_KEY: ENCRYPTION_KEY,
        GITHUB_API_URL: fake.urls.api,
        GITHUB_WEB_URL: fake.urls.web,
      },
    });
    const { until, exited, output } = watchOutput(child);
    const address = await until((text) => ADDRESS.exec(text)?.[0]);
    await finish(await createApp(address, fake.urls.web));
    await until((text) => /\n> $/.exec(text)?.[0]);
    child.stdin.write(`save ${OWNER.login}\n`);

    expect(await exited).toBe(0);
    const secrets = ["github-client-secret", "github-webhook-secret"].map((name) =>
      fs.readFileSync(join(target, name), "utf8"),
    );
    for (const secret of [...secrets, ENCRYPTION_KEY]) {
      expect(output()).not.toContain(secret);
      expect(child.spawnargs.join(" ")).not.toContain(secret);
    }
    expect(output()).not.toContain("PRIVATE KEY");
  },
  PROCESS_TIMEOUT,
);
