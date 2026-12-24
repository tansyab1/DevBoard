import { spawn } from "node:child_process";
import { generateKeyPairSync, randomBytes } from "node:crypto";
import fs from "node:fs";
import { request as httpRequest, type IncomingHttpHeaders } from "node:http";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import { readConfig } from "@/platform/config";
import { loadAppKey } from "@/platform/seal";
import { watchOutput } from "../../tests/helpers/child-output";
import { OWNER } from "../fake-github/app";
import { startFakeGithub, type FakeGithub } from "../fake-github/server";

const PROCESS_TIMEOUT = 60_000;
const HALF_HOUR = 30 * 60_000;
const ROOT = resolve(import.meta.dirname, "../..");
const ENCRYPTION_KEY = randomBytes(32).toString("base64");
const APP_URL = "http://localhost:3000";
const KEY_FILE = "github-app.key.sealed";
const CLIENT_FILE = "github-client-secret";
const WEBHOOK_FILE = "github-webhook-secret";
const READ_ONLY = { metadata: "read", contents: "read", issues: "read", pull_requests: "read" };

/** An answer of GitHub whose secrets the test knows, so that it can search for them. */
const { privateKey } = generateKeyPairSync("rsa", { modulusLength: 2048 });
const PEM = privateKey.export({ type: "pkcs1", format: "pem" }).toString();
const PEM_LINES = [
  ...PEM.trim().split("\n"),
  ...privateKey.export({ type: "pkcs8", format: "pem" }).toString().trim().split("\n"),
];
const CLIENT_SECRET = "marker-client-secret";
const WEBHOOK_SECRET = "marker-webhook-secret";
const ANSWER = {
  id: 77,
  slug: "my-devboard",
  owner: { id: OWNER.id, login: "marker-login" },
  client_id: "Iv1.marker",
  client_secret: CLIENT_SECRET,
  webhook_secret: WEBHOOK_SECRET,
  pem: PEM,
  permissions: READ_ONLY,
};

/** Only these three: with spies on the whole module, the HTTP client of Node.js hangs. */
vi.mock("node:fs", async (importOriginal) => {
  const { default: original } = await importOriginal<{ default: typeof fs }>();
  const spies = {
    mkdirSync: vi.fn(original.mkdirSync),
    statSync: vi.fn(original.statSync),
    writeFileSync: vi.fn(original.writeFileSync),
  };
  return { ...original, ...spies, default: { ...original, ...spies } };
});

const startFolder = process.cwd();
/** Holds DevBoard's own folder, in which the command runs, and the new folder beside it. */
let base: string;
let target: string;
let fake: FakeGithub;

beforeEach(async () => {
  base = fs.realpathSync(fs.mkdtempSync(join(tmpdir(), "devboard-register-")));
  target = join(base, "app");
  fs.mkdirSync(join(base, "devboard"));
  process.chdir(join(base, "devboard"));
  fake = await startFakeGithub();
  vi.stubEnv("DEVBOARD_ENV", "test");
  vi.stubEnv("APP_URL", APP_URL);
  vi.stubEnv("APP_ENCRYPTION_KEY", ENCRYPTION_KEY);
  vi.stubEnv("GITHUB_API_URL", fake.urls.api);
  vi.stubEnv("GITHUB_WEB_URL", fake.urls.web);
});
afterEach(async () => {
  vi.useRealTimers();
  process.exitCode = undefined;
  process.chdir(startFolder);
  await fake.close();
  fs.rmSync(base, { recursive: true, force: true });
});

interface Page {
  readonly status: number;
  readonly headers: IncomingHttpHeaders;
  readonly text: string;
}

/** Not `fetch`, which does not let a caller choose `Host`. */
function visit(
  address: string | URL,
  { method = "GET", headers = {}, body = "", path = undefined as string | undefined } = {},
): Promise<Page> {
  return new Promise((done, reject) => {
    const options = { method, headers, ...(path !== undefined && { path }) };
    const request = httpRequest(address, options, (response) => {
      let text = "";
      response.on("data", (chunk: Buffer) => (text += chunk.toString()));
      response.on("end", () => {
        done({ status: Number(response.statusCode), headers: response.headers, text });
      });
    });
    request.on("error", reject);
    request.end(body);
  });
}

const unescape = (text: string) =>
  text
    .replaceAll("&quot;", '"')
    .replaceAll("&#39;", "'")
    .replaceAll("&lt;", "<")
    .replaceAll("&amp;", "&");

/** The address and the fields of the only form of a page. */
function formOf(html: string) {
  const action = unescape(/<form[^>]* action="([^"]+)"/.exec(html)?.[1] ?? "");
  const fields = [...html.matchAll(/<input[^>]* name="(\w+)"[^>]* value="([^"]*)"/g)].map(
    ([, name = "", value = ""]) => [name, unescape(value)],
  );
  return { action, fields: Object.fromEntries(fields) as Record<string, string> };
}

const cookieOf = ({ headers }: Page) => String(headers["set-cookie"]?.[0]).split(";")[0] ?? "";

const send = (address: string | URL, fields: Record<string, string>) =>
  visit(address, {
    method: "POST",
    headers: { "content-type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams(fields).toString(),
  });

/** What the owner's browser does, up to the address to which GitHub sends it back. */
async function createApp(address: string) {
  const first = await visit(address);
  const form = formOf(first.text);
  const confirm = formOf((await send(form.action, form.fields)).text);
  const created = await send(new URL(confirm.action, fake.urls.web), confirm.fields);
  const manifest = JSON.parse(form.fields.manifest ?? "") as Record<string, unknown>;
  return { cookie: cookieOf(first), callback: String(created.headers.location), manifest, first };
}

const finish = ({ callback, cookie }: { callback: string; cookie: string }) =>
  visit(callback, { headers: { cookie } });

const answerWith = (body: unknown, status = 201) =>
  fake.control.addFault({
    match: { kind: "manifest_conversion" },
    effect: { type: "answer", status, body },
  });

/** Runs the command in this process, so that its coverage is measured. */
function start(...args: string[]) {
  let output = "";
  const keep = (chunk: unknown) => {
    output += String(chunk);
    return true;
  };
  vi.spyOn(process.stdout, "write").mockImplementation(keep);
  vi.spyOn(process.stderr, "write").mockImplementation(keep);
  vi.spyOn(process, "argv", "get").mockReturnValue(["node", "register.ts", ...args]);
  vi.resetModules();
  const ended = import("./register").then(() => {
    expectNothingSecret(output);
    return { output, exitCode: process.exitCode ?? 0 };
  });
  const address = () =>
    vi.waitFor(
      () => {
        const found = /http:\/\/127\.0\.0\.1:\d+\/$/m.exec(output)?.[0];
        if (found === undefined) throw new Error(`No address in: ${output}`);
        return found;
      },
      { timeout: 10_000 },
    );
  return { ended, address, output: () => output };
}

const SECRETS = [ENCRYPTION_KEY, CLIENT_SECRET, WEBHOOK_SECRET, ...PEM_LINES];
function expectNothingSecret(text: string) {
  for (const secret of SECRETS) expect(text).not.toContain(secret);
}

/** Every text that the command wrote to any file, also to one that is gone. */
const written = () =>
  vi.mocked(fs.writeFileSync).mock.calls.map(([, data]) => Buffer.from(data as string).toString());

const modeOf = (path: string) => fs.statSync(path).mode & 0o777;
const read = (name: string) => fs.readFileSync(join(target, name), "utf8");

/** The settings that the command prints, as `.env` gives them to a process. */
function printedSettings(output: string): Record<string, string> {
  const lines = [...output.matchAll(/^([A-Z_]+)=(.*)$/gm)];
  return Object.fromEntries(
    lines.map(([, name, value]) => [name, value?.replaceAll("'", "")]),
  ) as Record<string, string>;
}

const expectNothingSaved = () => expect(fs.readdirSync(base)).toEqual(["devboard"]);

describe("registers the App", () => {
  test("the manifest asks for four read permissions and no write, and the App is private", async () => {
    const command = start(target);
    const app = await createApp(await command.address());
    await finish(app);
    await command.ended;

    expect(app.manifest).toMatchObject({ default_permissions: READ_ONLY, public: false });
    expect(app.manifest.redirect_url).toBe(app.callback.split("?")[0]);
  });

  test("the key is sealed and never printed", async () => {
    answerWith(ANSWER);
    const command = start(target);
    const app = await createApp(await command.address());
    const last = await finish(app);
    const { output, exitCode } = await command.ended;

    expect(exitCode).toBe(0);
    expect(last.status).toBe(200);
    expect(last.text).toContain("registered");
    expect(last.headers["cache-control"]).toBe("no-store");
    const key = loadAppKey({
      appKey: { form: "sealed", path: join(target, KEY_FILE) },
      encryptionKey: ENCRYPTION_KEY,
    });
    expect(key.equals(privateKey)).toBe(true);
    expect(read(CLIENT_FILE)).toBe(CLIENT_SECRET);
    expect(read(WEBHOOK_FILE)).toBe(WEBHOOK_SECRET);
    expect(fs.readdirSync(target).sort()).toEqual([KEY_FILE, CLIENT_FILE, WEBHOOK_FILE]);

    expect(output).not.toContain("marker-login");
    expectNothingSecret(app.first.text + last.text + JSON.stringify([app.first, last]));
    expectNothingSecret(JSON.stringify(fake.control.requests({})));
    // Not even for a moment, in no file.
    for (const text of written()) for (const line of PEM_LINES) expect(text).not.toContain(line);
  });

  test("only the owner of the files may read them, from their creation on", async () => {
    const umask = process.umask(0);
    try {
      const command = start(target);
      await finish(await createApp(await command.address()));
      await command.ended;
    } finally {
      process.umask(umask);
    }
    expect(modeOf(target)).toBe(0o700);
    for (const name of fs.readdirSync(target)) expect(modeOf(join(target, name))).toBe(0o600);
    const calls = vi
      .mocked(fs.writeFileSync)
      .mock.calls.filter(([p]) => String(p).includes(target));
    expect(calls.length).toBeGreaterThanOrEqual(3);
    for (const [, , options] of calls) expect(options).toMatchObject({ mode: 0o600, flag: "wx" });
  });

  test("web and worker accept the settings that it prints", async () => {
    const command = start(target);
    await finish(await createApp(await command.address()));
    const { output } = await command.ended;
    const settings = printedSettings(output);
    const common = { DEVBOARD_ENV: "production", APP_URL: "https://devboard.example.com" };
    const env = {
      ...common,
      ...settings,
      DATABASE_URL: "postgres://a:b@db:5432/devboard?sslmode=verify-full",
    };

    expect(settings).toMatchObject({ OWNER_GITHUB_ID: String(OWNER.id), GITHUB_APP_ID: "3101" });
    expect(readConfig("web", env)).toMatchObject({
      githubAppSlug: settings.GITHUB_APP_SLUG,
      githubClientSecret: read(CLIENT_FILE),
      githubWebhookSecret: read(WEBHOOK_FILE),
    });
    const worker = readConfig("worker", { ...env, APP_ENCRYPTION_KEY: ENCRYPTION_KEY });
    expect(worker.appKey.form).toBe("sealed");
    expect(loadAppKey(worker).asymmetricKeyType).toBe("rsa");
  });

  test("without a webhook secret there is no file and no setting for it", async () => {
    answerWith({ ...ANSWER, webhook_secret: null });
    const command = start(target);
    await finish(await createApp(await command.address()));
    const { output, exitCode } = await command.ended;

    expect(exitCode).toBe(0);
    expect(output).not.toContain("GITHUB_WEBHOOK_SECRET");
    expect(fs.existsSync(join(target, WEBHOOK_FILE))).toBe(false);
  });

  test("a path with a space is printed in quotes", async () => {
    target = join(base, "my app");
    const command = start(target);
    await finish(await createApp(await command.address()));
    const { output } = await command.ended;
    expect(output).toContain(`GITHUB_APP_KEY_SEALED_FILE='${join(target, KEY_FILE)}'`);
  });

  test("the settings can come from .env, and it stays as it is", async () => {
    vi.stubEnv("APP_ENCRYPTION_KEY", undefined);
    const text = `APP_ENCRYPTION_KEY=${ENCRYPTION_KEY}\nOWNER_GITHUB_ID=${OWNER.id}\nGITHUB_APP_ID=\n`;
    fs.writeFileSync(".env", text);
    const command = start(target);
    await finish(await createApp(await command.address()));
    const { output, exitCode } = await command.ended;

    expect(exitCode).toBe(0);
    expect(output).not.toContain("another GitHub account");
    expect(fs.readFileSync(".env", "utf8")).toBe(text);
  });

  test("says so when another account than the one in .env made the App", async () => {
    fs.writeFileSync(".env", "OWNER_GITHUB_ID=5\n");
    const command = start(target);
    await finish(await createApp(await command.address()));
    expect((await command.ended).output).toContain("another GitHub account");
  });
});

describe("refuses before it asks GitHub for anything", () => {
  async function expectRefusal(text: string, ...args: string[]) {
    const { output, exitCode } = await start(...args).ended;
    expect(exitCode).toBe(1);
    expect(output).toContain(text);
    expect(fake.control.requests({})).toEqual([]);
  }

  test.each([
    ["no folder", []],
    ["two folders", ["one", "two"]],
  ])("%s", (_name, args) => expectRefusal("Usage: pnpm github:register", ...args));

  test("a folder that exists, and leaves the key in it alone", async () => {
    fs.mkdirSync(target);
    fs.writeFileSync(join(target, KEY_FILE), "keep");
    await expectRefusal("EEXIST", target);
    expect(read(KEY_FILE)).toBe("keep");
  });

  test("a folder below one that does not exist", () =>
    expectRefusal("ENOENT", join(target, "deeper")));

  test("a folder inside DevBoard, also through a link", async () => {
    await expectRefusal("outside", "secrets");
    fs.symlinkSync(join(base, "devboard"), join(base, "link"));
    await expectRefusal("outside", join(base, "link", "secrets"));
    expect(fs.readdirSync(".")).toEqual([]);
  });

  test("a name that cannot stand in .env", () =>
    expectRefusal("quotation mark", join(base, "it's")));

  test("an App in .env, by the names of its settings only", async () => {
    fs.writeFileSync(".env", "GITHUB_APP_ID=12345\nGITHUB_CLIENT_SECRET=marker-client-secret\n");
    await expectRefusal("GITHUB_APP_ID, GITHUB_CLIENT_SECRET", target);
    expectNothingSaved();
  });

  test("wrong settings, by their names", async () => {
    vi.stubEnv("APP_ENCRYPTION_KEY", CLIENT_SECRET);
    await expectRefusal("APP_ENCRYPTION_KEY", target);
    expectNothingSaved();
  });

  test("a disk without permissions of its own", async () => {
    vi.mocked(fs.statSync).mockReturnValueOnce({ mode: 0o100_644 } as fs.Stats);
    await expectRefusal("other accounts", target);
    expectNothingSaved();
  });

  test("a folder in which the key cannot be sealed", async () => {
    const umask = process.umask(0o777);
    try {
      const { output, exitCode } = await start(target).ended;
      expect(exitCode).toBe(1);
      expect(output).toContain(
        "No key can be sealed in the new folder. Choose another place (EACCES)",
      );
      expect(output).toContain(`Delete the folder ${target} yourself`);
    } finally {
      process.umask(umask);
    }
    fs.rmdirSync(target);
  });
});

describe("the page on this computer", () => {
  /** Starts the command, runs the check, and stops it as Ctrl+C does. */
  async function whileWaiting(check: (address: string) => Promise<void>) {
    const command = start(target);
    try {
      await check(await command.address());
    } finally {
      process.emit("SIGINT");
      await command.ended;
    }
  }

  test("listens on the loopback address only and sends strict headers", () =>
    whileWaiting(async (address) => {
      const { status, headers, text } = await visit(address);
      expect(new URL(address).hostname).toBe("127.0.0.1");
      expect(status).toBe(200);
      expect(headers).toMatchObject({
        "cache-control": "no-store",
        "referrer-policy": "no-referrer",
        "x-content-type-options": "nosniff",
      });
      expect(headers["content-security-policy"]).toContain("default-src 'none'");
      expect(headers["content-security-policy"]).toContain(`form-action 'self' ${fake.urls.web}`);
      expect(headers["content-security-policy"]).toContain("frame-ancestors 'none'");
      expect(headers["set-cookie"]?.[0]).toMatch(/; HttpOnly; SameSite=Lax; Path=\//);
      expect(formOf(text).action).toMatch(/\/settings\/apps\/new\?state=[\w-]{43}$/);
    }));

  test.each(["localhost", "attacker.example", "127.0.0.1"])(
    "refuses the host %j, so a rebound name reads nothing",
    (host) =>
      whileWaiting(async (address) => {
        const answer = await visit(address, { headers: { host } });
        expect(answer.status).toBe(403);
        expect(answer.text).not.toContain("manifest");
      }),
  );

  test("shows the form to one browser only", () =>
    whileWaiting(async (address) => {
      const cookie = cookieOf(await visit(address));
      const stranger = await visit(address);
      expect(stranger.status).toBe(403);
      expect(stranger.text).not.toContain("manifest");
      expect((await visit(address, { headers: { cookie: `other=1; ${cookie}` } })).status).toBe(
        200,
      );
    }));

  test("another website cannot open it", () =>
    whileWaiting(async (address) => {
      const headers = { "sec-fetch-site": "cross-site" };
      expect((await visit(address, { headers })).status).toBe(403);
      expect((await visit(address, { headers: { "sec-fetch-site": "none" } })).status).toBe(200);
    }));

  test("other methods and paths get nothing", () =>
    whileWaiting(async (address) => {
      expect((await visit(address, { method: "POST" })).status).toBe(405);
      expect((await visit(address, { path: "/favicon.ico" })).status).toBe(404);
      expect((await visit(address, { path: "//" })).status).toBe(404);
    }));

  test("a wrong or missing state, cookie or code goes no further, and the right one still works", async () => {
    const command = start(target);
    const { cookie, callback } = await createApp(await command.address());
    const change = (edit: (url: URL) => void) => {
      const url = new URL(callback);
      edit(url);
      return url;
    };
    const wrong = [
      [change((url) => url.searchParams.set("state", "x".repeat(43))), cookie, 403],
      [change((url) => url.searchParams.delete("state")), cookie, 403],
      [change((url) => url.searchParams.append("state", "x")), cookie, 403],
      [new URL(callback), "devboard_register=x", 403],
      [new URL(callback), "", 403],
      [change((url) => url.searchParams.delete("code")), cookie, 400],
      [change((url) => url.searchParams.set("code", "../user")), cookie, 400],
    ] as const;
    for (const [address, sent, status] of wrong) {
      expect((await visit(address, { headers: { cookie: sent } })).status).toBe(status);
    }
    expect(fake.control.requests({ kind: "manifest_conversion" })).toEqual([]);

    await finish({ cookie, callback });
    expect((await command.ended).exitCode).toBe(0);
  });

  test("works once, and nothing listens afterwards", async () => {
    fake.control.addFault({
      match: { kind: "manifest_conversion" },
      effect: { type: "delay", ms: 300 },
    });
    const command = start(target);
    const address = await command.address();
    const app = await createApp(address);
    const first = finish(app);
    await vi.waitFor(() =>
      expect(fake.control.requests({ kind: "manifest_conversion" })).toHaveLength(1),
    );
    expect((await finish(app)).status).toBe(410);
    expect((await visit(address, { headers: { cookie: app.cookie } })).status).toBe(410);

    expect((await first).status).toBe(200);
    await command.ended;
    expect(fake.control.requests({ kind: "manifest_conversion" })).toHaveLength(1);
    await expect(visit(address)).rejects.toThrow("ECONNREFUSED");
  });
});

describe("ends without an App", () => {
  /** The whole flow with a failure at its end. The browser must hear about it too. */
  async function fail(prepare: () => void = () => undefined) {
    const command = start(target);
    const app = await createApp(await command.address());
    prepare();
    const last = await finish(app);
    const result = await command.ended;
    expect(result.exitCode).toBe(1);
    expect(last.status).toBe(502);
    expect(last.text).toContain("terminal");
    expectNothingSecret(last.text);
    // The code is worth the key for an hour.
    expect(result.output).not.toContain(new URL(app.callback).searchParams.get("code"));
    expectNothingSaved();
    return result.output;
  }

  test("when the code is refused, and says what to do at GitHub", async () => {
    const output = await fail(() => fake.control.advanceClock({ ms: 2 * HALF_HOUR }));
    expect(output).toContain("404");
    expect(output).toContain(`${fake.urls.web}/settings/apps`);
    expect(output).toContain("Delete GitHub App");
  });

  test("when the connection breaks half-way", async () => {
    fake.control.addFault({
      match: { kind: "manifest_conversion" },
      effect: { type: "disconnect" },
    });
    const output = await fail();
    expect(output).toContain("network");
    expect(output).toContain("Delete GitHub App");
  });

  test.each([
    ["no JSON", `${PEM}{`],
    ["no key", { ...ANSWER, pem: `${CLIENT_SECRET} is no key` }],
    ["an empty secret", { ...ANSWER, client_secret: "" }],
    ["a slug with control characters", { ...ANSWER, slug: `x\u001b[2J${CLIENT_SECRET}` }],
  ])("when the answer has %s", async (_name, body) => {
    answerWith(body);
    expect(await fail()).toContain("not the answer");
  });

  test.each([
    ["a write permission", { ...READ_ONLY, contents: "write" }],
    ["one permission more", { ...READ_ONLY, actions: "read" }],
    ["one permission less", { metadata: "read", contents: "read", issues: "read" }],
  ])("when the App was given %s", async (_name, permissions) => {
    answerWith({ ...ANSWER, permissions });
    const output = await fail();
    expect(output).toContain("four read permissions");
    expect(output).toContain(`${fake.urls.web}/settings/apps/my-devboard`);
  });

  test("when saving fails, because the key cannot be fetched again", async () => {
    answerWith(ANSWER);
    const output = await fail(() => fs.chmodSync(target, 0o500));
    expect(output).toContain("EACCES");
    expect(output).toContain("shows its key only once");
    expect(output).toContain(`${fake.urls.web}/settings/apps/my-devboard`);
  });

  test("when the sealed key cannot be read back", async () => {
    answerWith(ANSWER);
    const umask = process.umask();
    try {
      expect(await fail(() => process.umask(0o777))).toContain("cannot be read as expected");
    } finally {
      process.umask(umask);
    }
  });

  test("when the second file cannot be written, and removes the first one", async () => {
    answerWith(ANSWER);
    const output = await fail(() => fs.writeFileSync(join(target, CLIENT_FILE), "in the way"));
    expect(output).toContain("EEXIST");
  });

  test("after thirty minutes", async () => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    const command = start(target);
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    const address = await vi.waitFor(async () => {
      await new Promise((done) => setImmediate(done));
      return (
        /http:\/\/127\.0\.0\.1:\d+\/$/m.exec(command.output())?.[0] ?? Promise.reject(new Error())
      );
    });
    vi.advanceTimersByTime(HALF_HOUR - 1);
    expect((await visit(address)).status).toBe(200);
    vi.advanceTimersByTime(1);
    const { output, exitCode } = await command.ended;

    expect(exitCode).toBe(1);
    expect(output).toContain("30 minutes");
    await expect(visit(address)).rejects.toThrow("ECONNREFUSED");
    expectNothingSaved();
  });

  test.each(["SIGINT", "SIGTERM", "SIGHUP"] as const)(
    "after %s, also while GitHub answers",
    async (signal) => {
      fake.control.addFault({ match: { kind: "manifest_conversion" }, effect: { type: "hang" } });
      const listeners = process.listenerCount(signal);
      const command = start(target);
      const last = finish(await createApp(await command.address()));
      await vi.waitFor(() =>
        expect(fake.control.requests({ kind: "manifest_conversion" })).toHaveLength(1),
      );
      process.emit(signal);
      const { output, exitCode } = await command.ended;

      expect((await last).status).toBe(502);
      expect(exitCode).toBe(1);
      expect(output).toContain("Stopped");
      expect(output).toContain("If you chose Create GitHub App");
      expect(output).toContain("Delete GitHub App");
      expect(process.listenerCount(signal)).toBe(listeners);
      expectNothingSaved();
    },
  );

  test("with a browser that is gone", async () => {
    answerWith(ANSWER);
    const command = start(target);
    const app = await createApp(await command.address());
    const request = httpRequest(app.callback, { headers: { cookie: app.cookie } });
    request.on("error", () => undefined);
    fake.control.clearFaults();
    fake.control.addFault({
      match: { kind: "manifest_conversion" },
      effect: { type: "delay", ms: 200 },
    });
    request.end();
    await vi.waitFor(() =>
      expect(fake.control.requests({ kind: "manifest_conversion" })).toHaveLength(1),
    );
    request.destroy();
    expect((await command.ended).exitCode).toBe(0);
  });

  test("with an unexpected failure, without its message", async () => {
    vi.mocked(fs.mkdirSync).mockImplementationOnce(() => {
      throw new TypeError(CLIENT_SECRET);
    });
    const { output, exitCode } = await start(target).ended;
    expect(exitCode).toBe(1);
    expect(output).toContain("unexpected");
  });
});

test(
  "runs as a process, without a secret in its arguments, and ends by itself",
  async () => {
    const args = [
      join(ROOT, "node_modules/tsx/dist/cli.mjs"),
      `--tsconfig=${join(ROOT, "tsconfig.json")}`,
      "--conditions=react-server",
      join(ROOT, "tools/github-app/register.ts"),
      target,
    ];
    const child = spawn(process.execPath, args, { stdio: ["ignore", "pipe", "pipe"] });
    const { until, exited, output } = watchOutput(child);
    const address = await until((text) => /http:\/\/127\.0\.0\.1:\d+\/$/m.exec(text)?.[0]);
    await finish(await createApp(address));

    expect(await exited).toBe(0);
    for (const secret of [read(CLIENT_FILE), read(WEBHOOK_FILE), ENCRYPTION_KEY]) {
      expect(output()).not.toContain(secret);
      expect(child.spawnargs.join(" ")).not.toContain(secret);
    }
    expect(output()).not.toContain("PRIVATE KEY");
  },
  PROCESS_TIMEOUT,
);
