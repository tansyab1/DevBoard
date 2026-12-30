import { generateKeyPairSync, randomBytes, type KeyObject } from "node:crypto";
import {
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  statSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import type * as fileSystem from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { inspect } from "node:util";
import { afterAll, beforeAll, describe, expect, test, vi } from "vitest";
import { ConfigError, readConfig, type AppKeyFile } from "@/platform/config";
import { createSealedAppKey, loadAppKey, parseAppKey } from "./index";
import { seal } from "./seal";

vi.mock("node:fs", async (importOriginal) => {
  const original = await importOriginal<typeof fileSystem>();
  return { ...original, writeFileSync: vi.fn(original.writeFileSync) };
});

/** Part of every path, which must never reach a message. */
const MARKER = "marker-path";
const ENCRYPTION_KEY = randomBytes(32).toString("base64");
const { privateKey, publicKey } = generateKeyPairSync("rsa", { modulusLength: 2048 });
const PEM = pem(privateKey);

let folder: string;
let count = 0;
beforeAll(() => {
  folder = mkdtempSync(join(tmpdir(), "devboard-seal-"));
});
afterAll(() => rmSync(folder, { recursive: true, force: true }));

/** The form that GitHub offers for download. */
function pem(key: KeyObject): string {
  return key.export({ type: "pkcs1", format: "pem" }).toString();
}

const newPath = () => join(folder, `${MARKER}-${(count += 1)}`);

function sealedFile(): string {
  const path = newPath();
  createSealedAppKey(path, privateKey, ENCRYPTION_KEY);
  return path;
}

const load = (path: string, encryptionKey = ENCRYPTION_KEY, form: AppKeyFile["form"] = "sealed") =>
  loadAppKey({ appKey: { form, path }, encryptionKey });

function refusal(run: () => unknown): ConfigError {
  try {
    run();
  } catch (error) {
    expect(error).toBeInstanceOf(ConfigError);
    return error as ConfigError;
  }
  throw new Error("was not refused");
}

describe("the sealed file", () => {
  test("gives the same key back, as an object that does not print itself", () => {
    const key = load(sealedFile());
    expect(key.equals(privateKey)).toBe(true);
    expect(inspect(key, { depth: null, showHidden: true })).not.toContain("PRIVATE KEY-----");
  });

  test("can be read only by its owner, whatever the umask is", () => {
    const umask = process.umask(0);
    try {
      expect(statSync(sealedFile()).mode & 0o777).toBe(0o600);
    } finally {
      process.umask(umask);
    }
  });

  test("leaves nothing behind when the disk is full, so the next run works", () => {
    const path = newPath();
    const before = readdirSync(folder);
    vi.mocked(writeFileSync).mockImplementationOnce((file, text) => {
      // Without `flush`: only the product has to wait for the disk.
      writeFileSync(file, (text as string).slice(0, 20), { flag: "wx" });
      throw Object.assign(new Error("full"), { code: "ENOSPC" });
    });

    expect(() => createSealedAppKey(path, privateKey, ENCRYPTION_KEY)).toThrow("full");

    expect(readdirSync(folder)).toEqual(before);
    createSealedAppKey(path, privateKey, ENCRYPTION_KEY);
    expect(load(path).equals(privateKey)).toBe(true);
    expect(readdirSync(folder)).toHaveLength(before.length + 1);
  });

  test("keeps a file that another program creates at the same moment", () => {
    const path = newPath();
    vi.mocked(writeFileSync).mockImplementationOnce((file, text, options) => {
      writeFileSync(file, text, options);
      writeFileSync(path, "keep");
    });

    expect(() => createSealedAppKey(path, privateKey, ENCRYPTION_KEY)).toThrow("EEXIST");

    expect(readFileSync(path, "utf8")).toBe("keep");
  });

  test("never replaces a file, and never follows a link", () => {
    const existing = newPath();
    writeFileSync(existing, "keep");
    const link = newPath();
    const target = newPath();
    symlinkSync(target, link);
    for (const path of [existing, link]) {
      expect(() => createSealedAppKey(path, privateKey, ENCRYPTION_KEY)).toThrow("EEXIST");
    }
    expect(readFileSync(existing, "utf8")).toBe("keep");
    expect(() => statSync(target)).toThrow("ENOENT");
  });

  test("is what the configuration of the worker takes for sealed in production", () => {
    const config = readConfig("worker", {
      APP_URL: "https://devboard.example.com",
      DATABASE_URL: "postgres://runtime:not-real@db:5432/devboard",
      OWNER_GITHUB_ID: "1000001",
      GITHUB_APP_ID: "2000002",
      GITHUB_APP_SLUG: "octo-app",
      GITHUB_CLIENT_ID: "Iv1.octo",
      GITHUB_APP_KEY_SEALED_FILE: sealedFile(),
      APP_ENCRYPTION_KEY: ENCRYPTION_KEY,
    });
    expect(config.appKey.form).toBe("sealed");
    expect(loadAppKey(config).equals(privateKey)).toBe(true);
  });
});

test("loads a plain key, which the configuration allows in test and development", () => {
  const path = newPath();
  writeFileSync(path, PEM);
  expect(load(path, ENCRYPTION_KEY, "plain").equals(privateKey)).toBe(true);
});

describe("names the setting, not the value", () => {
  const written = (content: string | Buffer) => {
    const path = newPath();
    writeFileSync(path, content);
    return path;
  };
  const changed = () => written(readFileSync(sealedFile(), "utf8").replace(/.$/, "!"));
  const sealedOther = () =>
    written(seal(Buffer.from("no key"), "github-app-private-key", ENCRYPTION_KEY));
  const derKey = () => written(privateKey.export({ type: "pkcs8", format: "der" }));

  test.each([
    ["a wrong APP_ENCRYPTION_KEY", () => load(sealedFile(), randomBytes(32).toString("base64"))],
    ["a changed file", () => load(changed())],
    ["an unsealed key that is no PEM text", () => load(derKey())],
    ["an unsealed key in the place of a sealed one", () => load(written(PEM))],
    ["a file that is gone", () => load(newPath())],
    ["sealed content that is no key", () => load(sealedOther())],
    ["a plain file that is no key", () => load(written("no key"), ENCRYPTION_KEY, "plain")],
  ])("%s", (_name, run) => {
    const error = refusal(run);
    expect(error.problems.map(({ variable }) => variable)).toEqual(["GITHUB_APP_KEY_SEALED_FILE"]);
    const shown = inspect(error, { depth: null, showHidden: true });
    for (const secret of [MARKER, ENCRYPTION_KEY, "PRIVATE KEY-----", "no key"]) {
      expect(shown).not.toContain(secret);
    }
  });

  test("a file that does not open also names APP_ENCRYPTION_KEY", () => {
    expect(refusal(() => load(changed())).message).toContain("APP_ENCRYPTION_KEY");
  });
});

describe("parseAppKey", () => {
  const ec = generateKeyPairSync("ec", { namedCurve: "P-256" }).privateKey;
  const short = generateKeyPairSync("rsa", { modulusLength: 1024 }).privateKey;

  test("accepts the PKCS#1 and PKCS#8 forms", () => {
    const pkcs8 = privateKey.export({ type: "pkcs8", format: "pem" }).toString();
    expect(parseAppKey(PEM)?.equals(privateKey)).toBe(true);
    expect(parseAppKey(pkcs8)?.equals(privateKey)).toBe(true);
  });

  test.each([
    ["an empty text", ""],
    ["a public key", publicKey.export({ type: "spki", format: "pem" }).toString()],
    ["a key of another algorithm", ec.export({ type: "pkcs8", format: "pem" }).toString()],
    ["an RSA key below 2048 bits", pem(short)],
    ["a cut key", PEM.slice(0, PEM.length / 2)],
    [
      "a key with a passphrase",
      privateKey
        .export({ type: "pkcs8", format: "pem", cipher: "aes-256-cbc", passphrase: "not-real" })
        .toString(),
    ],
  ])("refuses %s", (_name, text) => {
    expect(parseAppKey(text)).toBeUndefined();
  });
});
