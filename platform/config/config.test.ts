import { generateKeyPairSync, randomBytes } from "node:crypto";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { inspect, parseEnv } from "node:util";
import { afterAll, beforeAll, describe, expect, test, vi } from "vitest";
import { ConfigError, getConfig, readConfig, type ProcessName } from "./index";
import { unreadable } from "./source";

type Env = Record<string, string | undefined>;

const PROCESSES: ProcessName[] = ["web", "worker", "migrate", "github-setup"];
/** The rows of architecture §8 that are marked as secret and accept the `_FILE` form. */
const SECRETS = [
  "APP_ENCRYPTION_KEY",
  "DATABASE_MIGRATION_URL",
  "DATABASE_URL",
  "GITHUB_CLIENT_SECRET",
  "GITHUB_WEBHOOK_SECRET",
];
const HOST_OVERRIDES = ["GITHUB_API_URL", "GITHUB_WEB_URL", "NPM_REGISTRY_URL", "PYPI_URL"];
/** Part of every value that must never reach a message. */
const MARKER = "marker-value";

let folder: string;
let sealedFile: string;
let plainFile: string;

beforeAll(() => {
  folder = mkdtempSync(join(tmpdir(), "devboard-config-"));
  sealedFile = file("sealed", randomBytes(64));
  const { privateKey } = generateKeyPairSync("rsa", { modulusLength: 2048 });
  plainFile = file("plain", privateKey.export({ type: "pkcs1", format: "pem" }));
});
afterAll(() => rmSync(folder, { recursive: true, force: true }));

function file(name: string, content: string | Buffer): string {
  const path = join(folder, `${MARKER}-${name}`);
  writeFileSync(path, content);
  return path;
}

/** Every variable, valid for `production`, with throwaway values. */
function productionEnv(changes: Env = {}): Env {
  return {
    NODE_ENV: "production",
    DEVBOARD_ENV: "production",
    APP_URL: "https://devboard.example.com",
    DATABASE_URL: `postgres://runtime:${MARKER}@db:5432/devboard`,
    DATABASE_MIGRATION_URL: `postgresql://migration:${MARKER}@db:5432/devboard`,
    OWNER_GITHUB_ID: "1000001",
    GITHUB_APP_ID: "2000002",
    GITHUB_APP_SLUG: "octo-app",
    GITHUB_CLIENT_ID: "Iv1.octo",
    GITHUB_CLIENT_SECRET: `${MARKER}-client`,
    GITHUB_APP_KEY_SEALED_FILE: sealedFile,
    APP_ENCRYPTION_KEY: Buffer.alloc(32, 7).toString("base64"),
    ...changes,
  };
}

const testEnv = (changes: Env = {}) =>
  productionEnv({ DEVBOARD_ENV: "test", APP_URL: "http://localhost:3000", ...changes });

function refusal(name: ProcessName, env: Env): ConfigError {
  try {
    readConfig(name, env);
  } catch (error) {
    if (error instanceof ConfigError) return error;
    throw error;
  }
  throw new Error(`${name} accepted the configuration`);
}

/** The refusal must name the variable, and nothing printable of the error may hold the value. */
function expectRefused(name: ProcessName, env: Env, variable: string, value?: string) {
  const error = refusal(name, env);
  expect(error.problems.map((problem) => problem.variable)).toEqual([variable]);
  expect(error.message).toContain(variable);
  const printed = `${inspect(error, { depth: null, showHidden: true })}${JSON.stringify(error)}`;
  expect(printed).not.toContain(MARKER);
  if (value) expect(printed).not.toContain(value);
}

describe("wrong configuration, with NODE_ENV=production", () => {
  const required: [ProcessName, string[]][] = [
    [
      "web",
      [
        "APP_URL",
        "DATABASE_URL",
        "OWNER_GITHUB_ID",
        "GITHUB_APP_ID",
        "GITHUB_APP_SLUG",
        "GITHUB_CLIENT_ID",
        "GITHUB_CLIENT_SECRET",
      ],
    ],
    [
      "worker",
      [
        "APP_URL",
        "DATABASE_URL",
        "OWNER_GITHUB_ID",
        "GITHUB_APP_ID",
        "GITHUB_APP_SLUG",
        "GITHUB_CLIENT_ID",
        "GITHUB_APP_KEY_SEALED_FILE",
        "APP_ENCRYPTION_KEY",
      ],
    ],
    ["migrate", ["DATABASE_MIGRATION_URL"]],
    ["github-setup", ["APP_URL", "APP_ENCRYPTION_KEY"]],
  ];
  const rows = required.flatMap(([name, names]) =>
    names.map((variable) => [name, variable] as const),
  );

  test.each(rows)("%s names a missing variable without its value: %s", (name, variable) => {
    expectRefused(name, productionEnv({ [variable]: undefined }), variable);
    expectRefused(name, productionEnv({ [variable]: "" }), variable);
  });

  test("names every wrong variable at once", () => {
    const env = productionEnv({ APP_URL: undefined, OWNER_GITHUB_ID: `${MARKER}-id` });
    const error = refusal("web", env);
    expect(error.problems.map((problem) => problem.variable)).toEqual([
      "APP_URL",
      "OWNER_GITHUB_ID",
    ]);
    expect(error.message).not.toContain(MARKER);
  });

  test.each([undefined, ""])("a missing DEVBOARD_ENV means production: %o", (missing) => {
    const env = productionEnv({ DEVBOARD_ENV: missing });
    expect(readConfig("web", env).environment).toBe("production");
    const http = "http://devboard.example.com";
    expectRefused("web", { ...env, APP_URL: http }, "APP_URL", http);
    expectRefused("web", { ...env, APP_URL: "http://localhost:3000" }, "APP_URL");
    expectRefused("worker", { ...env, GITHUB_APP_KEY_SEALED_FILE: plainFile }, SEALED);
    expectRefused("web", { ...env, GITHUB_API_URL: "http://localhost:4000" }, "GITHUB_API_URL");
  });

  test.each(["prod", "Production", " test", "test ", "development,test", " "])(
    "an unknown DEVBOARD_ENV is refused and gives no loose rule: %o",
    (value) => {
      expectRefused("web", productionEnv({ DEVBOARD_ENV: value }), "DEVBOARD_ENV");
      const error = refusal("web", testEnv({ DEVBOARD_ENV: value }));
      expect(error.problems.map((problem) => problem.variable)).toEqual([
        "DEVBOARD_ENV",
        "APP_URL",
      ]);
    },
  );

  test("NODE_ENV decides no rule", () => {
    for (const NODE_ENV of ["development", "test", undefined]) {
      expectRefused("web", productionEnv({ NODE_ENV, APP_URL: "http://localhost" }), "APP_URL");
    }
  });
});

const SEALED = "GITHUB_APP_KEY_SEALED_FILE";

describe("refuses http, an unsealed key and host overrides in production", () => {
  test("http", () => {
    expectRefused("web", productionEnv({ APP_URL: "http://localhost" }), "APP_URL");
  });

  test("an unsealed key", () => {
    expectRefused("worker", productionEnv({ [SEALED]: plainFile }), SEALED, plainFile);
  });

  test.each(HOST_OVERRIDES)("%s, also with the real address", (variable) => {
    const loopback = "http://127.0.0.1:4000";
    expectRefused("web", productionEnv({ [variable]: loopback }), variable, loopback);
    expectRefused("worker", productionEnv({ [variable]: "https://api.github.com" }), variable);
    expectRefused("web", productionEnv({ [variable]: " " }), variable);
  });

  test("host overrides of GitHub during its setup", () => {
    const env = productionEnv({ GITHUB_WEB_URL: "https://github.com" });
    expectRefused("github-setup", env, "GITHUB_WEB_URL");
  });

  test("an empty override counts as not set, and the real hosts are used", () => {
    const empty = Object.fromEntries(HOST_OVERRIDES.map((variable) => [variable, ""]));
    expect(readConfig("web", productionEnv(empty))).toMatchObject({
      githubApiUrl: "https://api.github.com",
      githubWebUrl: "https://github.com",
      npmRegistryUrl: "https://registry.npmjs.org",
      pypiUrl: "https://pypi.org",
    });
  });
});

describe.each(["test", "development"])("DEVBOARD_ENV=%s", (DEVBOARD_ENV) => {
  const PUBLIC = [
    "https://devboard.example.com",
    "http://192.168.1.10:3000",
    "http://0.0.0.0:3000",
    "http://localhost.example.com",
    "http://127.0.0.1.example.com",
    "http://devboard.test.example.com",
    "http://test",
    "http://nottest",
    "http://[2001:db8::1]",
  ];

  test.each(PUBLIC)("refuses a public APP_URL: %s", (address) => {
    expectRefused("web", testEnv({ DEVBOARD_ENV, APP_URL: address }), "APP_URL", address);
  });

  test.each(PUBLIC)("refuses a public override host: %s", (address) => {
    const env = testEnv({ DEVBOARD_ENV, GITHUB_API_URL: address });
    expectRefused("worker", env, "GITHUB_API_URL", address);
  });

  test.each([
    ["http://localhost:3000", "http://localhost:3000"],
    ["https://localhost", "https://localhost"],
    ["http://127.0.0.1:3000/", "http://127.0.0.1:3000"],
    ["http://127.8.9.10", "http://127.8.9.10"],
    ["http://[::1]:3000", "http://[::1]:3000"],
    ["https://DevBoard.Test:443", "https://devboard.test"],
  ])("accepts %s", (address, origin) => {
    const env = testEnv({ DEVBOARD_ENV, APP_URL: address, GITHUB_API_URL: address });
    expect(readConfig("web", env)).toMatchObject({
      environment: DEVBOARD_ENV,
      appUrl: origin,
      githubApiUrl: origin,
    });
  });

  test("accepts a sealed and a plain key, and says which one it is", () => {
    const appKey = (path: string) =>
      readConfig("worker", testEnv({ DEVBOARD_ENV, [SEALED]: path })).appKey;
    expect(appKey(sealedFile)).toEqual({ form: "sealed", path: sealedFile });
    expect(appKey(plainFile)).toEqual({ form: "plain", path: plainFile });
  });
});

describe("NODE_TLS_REJECT_UNAUTHORIZED", () => {
  const cases = PROCESSES.flatMap((name) => [
    [name, "production", productionEnv] as const,
    [name, "test", testEnv] as const,
    [
      name,
      "development",
      (changes: Env) => testEnv({ DEVBOARD_ENV: "development", ...changes }),
    ] as const,
  ]);

  test.each(cases)("0 stops %s in %s", (name, _environment, env) => {
    const changes = { GITHUB_APP_KEY_SEALED_FILE: sealedFile, NODE_TLS_REJECT_UNAUTHORIZED: "0" };
    expectRefused(name, env(changes), "NODE_TLS_REJECT_UNAUTHORIZED");
  });

  test.each([undefined, "", "1"])("%o, which leaves the checks on, is accepted", (value) => {
    const env = productionEnv({ NODE_TLS_REJECT_UNAUTHORIZED: value });
    expect(readConfig("migrate", env).environment).toBe("production");
  });
});

describe("reads the _FILE form", () => {
  const readSecret = (content: string) => {
    const path = file("secret", content);
    return readConfig(
      "web",
      productionEnv({ GITHUB_CLIENT_SECRET: undefined, GITHUB_CLIENT_SECRET_FILE: path }),
    ).githubClientSecret;
  };
  const expectFileRefused = (path: string) =>
    expectRefused(
      "web",
      productionEnv({ GITHUB_CLIENT_SECRET: undefined, GITHUB_CLIENT_SECRET_FILE: path }),
      "GITHUB_CLIENT_SECRET_FILE",
      path,
    );

  test.each(SECRETS)("of %s", (variable) => {
    const env = productionEnv({ GITHUB_WEBHOOK_SECRET: `${MARKER}-webhook` });
    const path = file("each", `${env[variable]}\n`);
    const fromFile = { ...env, [variable]: undefined, [`${variable}_FILE`]: path };
    const fromEmpty = { ...fromFile, [variable]: "" };
    for (const name of PROCESSES) {
      expect(readConfig(name, fromFile)).toEqual(readConfig(name, env));
      expect(readConfig(name, fromEmpty)).toEqual(readConfig(name, env));
    }
  });

  test.each(["", "\n", "\r\n"])("with one line end removed: %j", (end) => {
    expect(readSecret(`${MARKER}-file${end}`)).toBe(`${MARKER}-file`);
  });

  test.each([
    ["an empty file", ""],
    ["a file with only a line end", "\n"],
    ["a second line end", `${MARKER}\n\n`],
    ["several lines", `${MARKER}\n${MARKER}`],
    ["a space at the end", `${MARKER} `],
    ["a byte order mark", `\uFEFF${MARKER}`],
    ["bytes that are not text", Buffer.from([0x6d, 0xff, 0xfe])],
  ])("and refuses %s", (_case, content) => {
    expectFileRefused(file("wrong", content));
  });

  test("and refuses a file that cannot be read", () => {
    expectFileRefused(join(folder, `${MARKER}-absent`));
    const directory = join(folder, `${MARKER}-directory`);
    mkdirSync(directory);
    expectFileRefused(directory);
    expectFileRefused(`${folder}/\0${MARKER}`);
  });

  test("and says why the system refused, but not which file", () => {
    const env = productionEnv({ DATABASE_URL: "", DATABASE_URL_FILE: `/${MARKER}/absent` });
    expect(refusal("web", env).message).toContain("ENOENT");
  });

  test("and prints no message of an error without a code", () => {
    expect(unreadable(new Error(MARKER))).toContain("unknown error");
    expect(unreadable(MARKER)).not.toContain(MARKER);
  });

  test("and refuses both forms at once, also with the same value", () => {
    const path = file("both", `${MARKER}-client`);
    const env = productionEnv({ GITHUB_CLIENT_SECRET_FILE: path });
    expectRefused("web", env, "GITHUB_CLIENT_SECRET", path);
    expect(refusal("web", env).message).toContain("GITHUB_CLIENT_SECRET_FILE");
  });
});

describe("the sealed key file", () => {
  test("is refused when it is absent, a folder or empty", () => {
    const paths = [join(folder, `${MARKER}-absent`), folder, file("empty", "")];
    for (const path of paths) {
      expectRefused("worker", productionEnv({ [SEALED]: path }), SEALED, path);
      expectRefused("worker", testEnv({ [SEALED]: path }), SEALED, path);
    }
  });

  test("counts as plain for each kind of private key in PEM form", () => {
    const { privateKey } = generateKeyPairSync("rsa", { modulusLength: 2048 });
    const pkcs8 = privateKey.export({ type: "pkcs8", format: "pem" });
    const encrypted = privateKey.export({
      type: "pkcs8",
      format: "pem",
      cipher: "aes-256-cbc",
      passphrase: MARKER,
    });
    for (const content of [pkcs8, encrypted, `# note\n${pkcs8.toString()}`]) {
      const path = file("pem", content);
      expectRefused("worker", productionEnv({ [SEALED]: path }), SEALED);
    }
  });
});

describe("refuses a malformed value without printing it", () => {
  const appUrls = [
    MARKER,
    `https://${MARKER}:99999`,
    `https://%zz${MARKER}`,
    `ftp://${MARKER}.example.com`,
    `https://user:${MARKER}@devboard.example.com`,
    `https://devboard.example.com/${MARKER}`,
    `https://devboard.example.com/?${MARKER}`,
    `https://devboard.example.com/#${MARKER}`,
    `https://devboard.example.com\n${MARKER}`,
    `https://devboard.example.com/ `,
  ];
  test.each(appUrls)("APP_URL %j", (value) => {
    expectRefused("web", productionEnv({ APP_URL: value }), "APP_URL", value);
  });

  test.each([
    ["DATABASE_URL", MARKER],
    ["DATABASE_URL", `mysql://user:${MARKER}@db/devboard`],
    ["DATABASE_URL", `postgres://user:${MARKER}@/devboard`],
    ["DATABASE_URL", `postgres://user:${MARKER}@db:99999/devboard`],
    ["OWNER_GITHUB_ID", "octo-owner"],
    ["OWNER_GITHUB_ID", "0"],
    ["OWNER_GITHUB_ID", "-5"],
    ["OWNER_GITHUB_ID", "1e6"],
    ["OWNER_GITHUB_ID", "0123"],
    ["OWNER_GITHUB_ID", "9007199254740993"],
    ["GITHUB_APP_ID", "12.5"],
    ["GITHUB_APP_SLUG", "octo/app"],
    ["GITHUB_CLIENT_ID", "Iv1 octo"],
    ["LOG_LEVEL", "verbose"],
    ["LOG_LEVEL", "silent"],
    ["TRUSTED_PROXY_HOPS", "-1"],
    ["TRUSTED_PROXY_HOPS", "11"],
    ["TRUSTED_PROXY_HOPS", "one"],
    ["GITHUB_CLIENT_SECRET", ` ${MARKER}`],
  ])("%s %j", (variable, value) => {
    expectRefused("web", productionEnv({ [variable]: value }), variable);
  });

  const key = (bytes: number) => Buffer.alloc(bytes, 7).toString("base64");
  test.each([
    MARKER,
    key(31),
    key(33),
    key(32).replace("=", ""),
    Buffer.alloc(32, 7).toString("hex"),
  ])("APP_ENCRYPTION_KEY %j", (value) => {
    const env = productionEnv({ APP_ENCRYPTION_KEY: value });
    expectRefused("worker", env, "APP_ENCRYPTION_KEY", value);
  });
});

describe("the result", () => {
  test("holds typed values and the defaults for web", () => {
    expect(readConfig("web", productionEnv())).toEqual({
      environment: "production",
      appUrl: "https://devboard.example.com",
      logLevel: "info",
      databaseUrl: `postgres://runtime:${MARKER}@db:5432/devboard`,
      ownerGithubId: 1000001,
      githubAppId: 2000002,
      githubAppSlug: "octo-app",
      githubClientId: "Iv1.octo",
      githubClientSecret: `${MARKER}-client`,
      githubWebhookSecret: undefined,
      trustedProxyHops: 0,
      githubApiUrl: "https://api.github.com",
      githubWebUrl: "https://github.com",
      npmRegistryUrl: "https://registry.npmjs.org",
      pypiUrl: "https://pypi.org",
    });
  });

  test("uses the optional values that are set", () => {
    const env = productionEnv({
      GITHUB_WEBHOOK_SECRET: `${MARKER}-webhook`,
      LOG_LEVEL: "warn",
      TRUSTED_PROXY_HOPS: "2",
    });
    expect(readConfig("web", env)).toMatchObject({
      githubWebhookSecret: `${MARKER}-webhook`,
      logLevel: "warn",
      trustedProxyHops: 2,
    });
  });

  test("gives each process only what it needs", () => {
    const env = productionEnv({ GITHUB_WEBHOOK_SECRET: `${MARKER}-webhook` });
    const keys = (name: ProcessName) => Object.keys(readConfig(name, env));
    const onlyWeb = ["githubClientSecret", "githubWebhookSecret", "trustedProxyHops"];
    const onlyWorker = ["appKey", "encryptionKey"];

    expect(keys("web")).toEqual(expect.arrayContaining(onlyWeb));
    expect(keys("worker")).toEqual(expect.arrayContaining(onlyWorker));
    for (const key of onlyWorker) expect(keys("web")).not.toContain(key);
    for (const key of onlyWeb) expect(keys("worker")).not.toContain(key);
    expect(keys("migrate")).toEqual(["environment", "databaseMigrationUrl"]);
    expect(keys("github-setup")).not.toContain("databaseUrl");
    for (const name of ["web", "worker", "github-setup"] as const) {
      expect(keys(name)).not.toContain("databaseMigrationUrl");
    }
  });

  test("is a new, read-only object, and the input stays unchanged", () => {
    const env = Object.freeze(productionEnv());
    const config = readConfig("worker", env);
    expect(Object.isFrozen(config)).toBe(true);
    expect(Object.isFrozen(config.appKey)).toBe(true);
    expect(readConfig("worker", env)).not.toBe(config);
  });
});

describe("getConfig", () => {
  test("reads process.env at the first call, not on import, and keeps the result", () => {
    for (const [name, value] of Object.entries(testEnv())) vi.stubEnv(name, value);
    const config = getConfig("web");
    expect(config).toEqual(readConfig("web", testEnv()));

    vi.stubEnv("APP_URL", "http://changed.test");
    expect(getConfig("web")).toBe(config);
    expect(getConfig("worker").appUrl).toBe("http://changed.test");
  });

  test("throws again after a failed call", () => {
    for (const name of Object.keys(testEnv())) vi.stubEnv(name, undefined);
    expect(() => getConfig("migrate")).toThrow(ConfigError);
    expect(() => getConfig("migrate")).toThrow("DATABASE_MIGRATION_URL");
  });
});

describe(".env.example", () => {
  const example = parseEnv(
    readFileSync(join(import.meta.dirname, "..", "..", ".env.example"), "utf8"),
  ) as Env;
  /** Read by Docker Compose, not by `platform/config` (architecture §9). */
  const COMPOSE_ONLY = ["COMPOSE_FILE", "COMPOSE_PROFILES"];

  function variablesRead(): string[] {
    const read = new Set<string>();
    const recorder = new Proxy(productionEnv(), {
      get: (target, name) => {
        read.add(String(name));
        return Reflect.get(target, name) as unknown;
      },
    });
    for (const name of PROCESSES) readConfig(name, recorder);
    return [...read];
  }

  test("lists every variable and gives no secret a value", () => {
    const read = variablesRead();
    expect(read).toEqual(expect.arrayContaining([...SECRETS, ...HOST_OVERRIDES, "DEVBOARD_ENV"]));
    expect(Object.keys(example).sort()).toEqual([...read, ...COMPOSE_ONLY].sort());

    const secrets = [...SECRETS, ...SECRETS.map((name) => `${name}_FILE`), SEALED];
    expect(secrets.filter((name) => example[name] !== "")).toEqual([]);
    expect(read.filter((name) => name.endsWith("_FILE")).sort()).toEqual(
      secrets.filter((name) => name.endsWith("_FILE")).sort(),
    );
  });

  test("starts in production once the empty names have values", () => {
    expect(example).toMatchObject({
      // Compose does not start with an empty one.
      COMPOSE_FILE: "compose.yaml",
      DEVBOARD_ENV: "production",
      APP_URL: "https://localhost",
      COMPOSE_PROFILES: "proxy",
    });
    const own = productionEnv();
    const filled = Object.fromEntries(
      Object.entries(example).map(([name, value]) => [name, value === "" ? own[name] : value]),
    );
    for (const name of PROCESSES) {
      expect(readConfig(name, filled)).toHaveProperty("environment", "production");
    }
  });
});
