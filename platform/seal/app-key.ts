import { createPrivateKey, randomUUID, type KeyObject } from "node:crypto";
import { linkSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { ConfigError, type Config } from "@/platform/config";
import { unreadable } from "@/platform/config/source";
import { open, seal } from "./seal";

/** Changing it makes every sealed App key unreadable. */
const PURPOSE = "github-app-private-key";
/** RS256, which GitHub asks for, needs at least this size (RFC 7518 §3.3). */
const MIN_RSA_BITS = 2048;
const OWNER_ONLY = 0o600;

type AppKeySettings = Pick<Config<"worker">, "appKey" | "encryptionKey">;

/** Reads a private RSA key without a passphrase. Gives `undefined` for everything else. */
export function parseAppKey(pem: string): KeyObject | undefined {
  let key: KeyObject;
  try {
    key = createPrivateKey(pem);
  } catch {
    return undefined;
  }
  const bits = Number(key.asymmetricKeyDetails?.modulusLength);
  return key.asymmetricKeyType === "rsa" && bits >= MIN_RSA_BITS ? key : undefined;
}

/**
 * Writes the sealed key to a new file that only its owner may read, and opens it once as a check.
 * Throws the error of the file system, for example `EEXIST`: it never replaces a file.
 *
 * The file gets its name only when it is complete and checked. A link does that in one step and fails
 * if the name is taken, also by a file that came a moment ago; a rename would replace that file.
 */
export function createSealedAppKey(path: string, key: KeyObject, encryptionKey: string): void {
  const pem = Buffer.from(key.export({ type: "pkcs8", format: "pem" }));
  const text = seal(pem, PURPOSE, encryptionKey);
  const temporary = join(dirname(path), `.devboard-seal-${randomUUID()}`);
  try {
    writeFileSync(temporary, text, { flag: "wx", mode: OWNER_ONLY, flush: true });
    loadAppKey({ appKey: { form: "sealed", path: temporary }, encryptionKey });
    linkSync(temporary, path);
  } finally {
    rmSync(temporary, { force: true });
  }
}

/**
 * The private key of the GitHub App. Only `worker` calls this, inside `startStep()`: the `ConfigError`
 * names the setting and holds no value, path or key.
 */
export function loadAppKey({ appKey, encryptionKey }: AppKeySettings): KeyObject {
  const text = attempt(() => readFileSync(appKey.path, "utf8"), unreadable);
  const pem = appKey.form === "sealed" ? openText(text, encryptionKey) : text;
  return (
    parseAppKey(pem) ?? refuse(`does not hold a private RSA key of ${MIN_RSA_BITS} bits or more`)
  );
}

const openText = (text: string, encryptionKey: string) =>
  attempt(
    () => open(text, PURPOSE, encryptionKey).toString(),
    // No colon behind the name of a secret: the log would take the rest of the text for its value.
    () =>
      "does not open with APP_ENCRYPTION_KEY, because the key is wrong or the file is changed or not sealed",
  );

function attempt<T>(step: () => T, reason: (error: unknown) => string): T {
  try {
    return step();
  } catch (error) {
    return refuse(reason(error));
  }
}

function refuse(reason: string): never {
  throw new ConfigError("worker", [{ variable: "GITHUB_APP_KEY_SEALED_FILE", reason }]);
}
