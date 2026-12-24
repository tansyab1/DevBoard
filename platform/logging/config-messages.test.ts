import { generateKeyPairSync, randomBytes } from "node:crypto";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, describe, expect, it } from "vitest";
import { ConfigError, readConfig, type ProcessName } from "@/platform/config";
import { connectionOptions } from "@/platform/db/address";
import { createSealedAppKey, loadAppKey } from "@/platform/seal";
import { scrubText } from "./scrub";

/*
 * The reason why a process did not start goes through the scrubber like every other text. Our own messages
 * must keep clear of its patterns, or the operator reads "[redacted]" instead of the explanation.
 */

const MARKER = "marker-value";
const KEY = randomBytes(32).toString("base64");
const folder = mkdtempSync(join(tmpdir(), "devboard-messages-"));
afterAll(() => rmSync(folder, { recursive: true, force: true }));

const file = (name: string, content: string) => {
  const path = join(folder, name);
  writeFileSync(path, content);
  return path;
};
const sealed = join(folder, "sealed");
createSealedAppKey(sealed, generateKeyPairSync("rsa", { modulusLength: 2048 }).privateKey, KEY);

const NAMES = [
  ...["DEVBOARD_ENV", "APP_URL", "LOG_LEVEL", "DATABASE_URL", "DATABASE_MIGRATION_URL"],
  ...["OWNER_GITHUB_ID", "GITHUB_APP_ID", "GITHUB_APP_SLUG", "GITHUB_CLIENT_ID"],
  ...["GITHUB_CLIENT_SECRET", "GITHUB_WEBHOOK_SECRET", "GITHUB_APP_KEY_SEALED_FILE"],
  ...["APP_ENCRYPTION_KEY", "TRUSTED_PROXY_HOPS", "GITHUB_API_URL", "GITHUB_WEB_URL"],
  ...["NPM_REGISTRY_URL", "PYPI_URL"],
];
const all = (value: string, suffix = "") =>
  Object.fromEntries(NAMES.map((name) => [`${name}${suffix}`, value]));
const PROCESSES: ProcessName[] = ["web", "worker", "migrate", "github-setup"];

function messageOf(run: () => unknown): string {
  try {
    run();
  } catch (error) {
    if (error instanceof ConfigError) return error.message;
    throw error;
  }
  throw new Error("was not refused");
}

const settings = Object.entries<Record<string, string>>({
  "nothing is set": {},
  "every value is wrong": { ...all(`${MARKER} !`), NODE_TLS_REJECT_UNAUTHORIZED: "0" },
  "every value is wrong in test": { ...all(`${MARKER} !`), DEVBOARD_ENV: "test" },
  "every value ends with a space": all(`${MARKER} `),
  "every number is too large": all("9".repeat(20)),
  "every secret is set twice": { ...all(MARKER), ...all(MARKER, "_FILE") },
  "every file is missing": all(join(folder, MARKER), "_FILE"),
  "every file is empty": all(file("empty", ""), "_FILE"),
  "the App key is empty": { GITHUB_APP_KEY_SEALED_FILE: file("empty", "") },
  "the App key is not sealed": {
    GITHUB_APP_KEY_SEALED_FILE: file("plain", `-----BEGIN PRIVATE KEY-----\n${MARKER}`),
  },
}).flatMap(([name, env]) =>
  PROCESSES.map((process): [string, () => unknown] => [
    `${process}: ${name}`,
    () => readConfig(process, env),
  ]),
);
const address = (parameters: string) => () =>
  connectionOptions("web", "production", `postgres://a:${MARKER}@db/x?${parameters}`);
const load = (path: string, encryptionKey: string) => () =>
  loadAppKey({ appKey: { form: "sealed", path }, encryptionKey });

const failures: [string, () => unknown][] = [
  ...settings,
  ["a wrong encryption key", load(sealed, randomBytes(32).toString("base64"))],
  ["a key file that is not sealed", load(file("text", MARKER), KEY)],
  ["a key file that is gone", load(join(folder, MARKER), KEY)],
  ["an address without TLS", address("")],
  ["an address with another parameter", address(`password=${MARKER}`)],
  ["an authority that is gone", address(`sslmode=verify-full&sslrootcert=${folder}/${MARKER}`)],
  ["an authority that is none", address(`sslmode=verify-full&sslrootcert=${folder}/empty`)],
];

describe("the reason why a process did not start can be read whole, and holds no value", () => {
  it.each(failures)("%s", (_case, run) => {
    const message = messageOf(run);

    expect(scrubText(message)).toBe(message.replaceAll("\n", " "));
    for (const secret of [MARKER, KEY, folder]) expect(message).not.toContain(secret);
  });
});

it.each([`APP_ENCRYPTION_KEY: ${KEY}`, `APP_ENCRYPTION_KEY=${KEY}`, `the key: ${KEY}`])(
  "a value behind the name of a secret is still removed",
  (text) => {
    expect(scrubText(text)).not.toContain(KEY.slice(0, 8));
  },
);
