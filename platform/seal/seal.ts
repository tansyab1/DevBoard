import "server-only";
import { createCipheriv, createDecipheriv, randomBytes } from "node:crypto";

/** Name, version and algorithm (JOSE name). A new format gets a new version. */
const HEADER = "devboard-seal.v1.A256GCM.";
const ALGORITHM = "aes-256-gcm";
const KEY_BYTES = 32;
const NONCE_BYTES = 12;
const TAG_BYTES = 16;

/** Sealing or opening failed. Never says why, and has no cause: both could describe key or content. */
export class SealError extends Error {
  override readonly name = "SealError";

  constructor() {
    super("The content cannot be sealed or opened with this key");
  }
}

/**
 * Encrypts `content` with AES-256-GCM (ADR-0002). `purpose` is not secret. It is bound to the text, so
 * that a text for one purpose does not open for another. `encryptionKey` is 32 bytes in base64.
 */
export function seal(content: Buffer, purpose: string, encryptionKey: string): string {
  const key = decodeKey(encryptionKey);
  const nonce = randomBytes(NONCE_BYTES);
  const cipher = createCipheriv(ALGORITHM, key, nonce, { authTagLength: TAG_BYTES });
  cipher.setAAD(additionalData(purpose));
  const parts = [nonce, cipher.update(content), cipher.final(), cipher.getAuthTag()];
  return encode(Buffer.concat(parts));
}

/** Gives the content of a sealed text back. Throws `SealError` if anything differs from `seal()`. */
export function open(text: string, purpose: string, encryptionKey: string): Buffer {
  const key = decodeKey(encryptionKey);
  const bytes = Buffer.from(text.slice(HEADER.length), "base64url");
  // The decoder skips characters that it does not know. Only the exact text of `seal()` is accepted,
  // which also checks the header.
  if (encode(bytes) !== text || bytes.length < NONCE_BYTES + TAG_BYTES) throw new SealError();

  const nonce = bytes.subarray(0, NONCE_BYTES);
  const decipher = createDecipheriv(ALGORITHM, key, nonce, { authTagLength: TAG_BYTES });
  decipher.setAAD(additionalData(purpose));
  decipher.setAuthTag(bytes.subarray(-TAG_BYTES));
  const content = decipher.update(bytes.subarray(NONCE_BYTES, -TAG_BYTES));
  try {
    return Buffer.concat([content, decipher.final()]);
  } catch {
    throw new SealError();
  }
}

const encode = (bytes: Buffer) => HEADER + bytes.toString("base64url");
const additionalData = (purpose: string) => Buffer.from(HEADER + purpose);

function decodeKey(encryptionKey: string): Buffer {
  const key = Buffer.from(encryptionKey, "base64");
  if (key.length !== KEY_BYTES) throw new SealError();
  return key;
}
