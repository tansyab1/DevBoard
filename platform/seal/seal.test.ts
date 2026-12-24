import { createCipheriv, randomBytes } from "node:crypto";
import { inspect } from "node:util";
import { describe, expect, test } from "vitest";
import { open, seal, SealError } from "./seal";

const PURPOSE = "test-purpose";
const HEADER = "devboard-seal.v1.A256GCM.";
const NONCE_BYTES = 12;
const TAG_BYTES = 16;

/** Part of the content that must never reach an error. */
const MARKER = "marker-content";
const CONTENT = Buffer.from(`${MARKER} äöü`);
const KEY = newKey();
const SEALED = seal(CONTENT, PURPOSE, KEY);

function newKey(): string {
  return randomBytes(32).toString("base64");
}

/** The error of `run`, after a check that it is the one typed error and gives nothing away. */
function refusal(run: () => unknown): string {
  let error: unknown;
  try {
    run();
  } catch (caught) {
    error = caught;
  }
  expect(error).toBeInstanceOf(SealError);
  const shown = [inspect(error, { depth: null, showHidden: true }), JSON.stringify(error)].join();
  for (const secret of [MARKER, KEY, SEALED, SEALED.slice(HEADER.length)]) {
    expect(shown).not.toContain(secret);
  }
  expect(error).not.toHaveProperty("cause");
  return (error as SealError).message;
}

test("opens what it sealed", () => {
  expect(open(SEALED, PURPOSE, KEY)).toEqual(CONTENT);
  expect(open(seal(Buffer.alloc(0), PURPOSE, KEY), PURPOSE, KEY)).toEqual(Buffer.alloc(0));
});

test("the sealed text names its version and algorithm, and does not hold the content", () => {
  expect(SEALED).toMatch(/^devboard-seal\.v1\.A256GCM\.[\w-]+$/);
  const bytes = Buffer.from(SEALED.slice(HEADER.length), "base64url");
  expect(bytes).toHaveLength(NONCE_BYTES + CONTENT.length + TAG_BYTES);
  expect(bytes.includes(MARKER)).toBe(false);
});

test("uses AES-256-GCM with the header and the purpose as additional data", () => {
  const nonce = randomBytes(NONCE_BYTES);
  const cipher = createCipheriv("aes-256-gcm", Buffer.from(KEY, "base64"), nonce);
  cipher.setAAD(Buffer.from(`${HEADER}${PURPOSE}`));
  const parts = [nonce, cipher.update(CONTENT), cipher.final(), cipher.getAuthTag()];
  const text = HEADER + Buffer.concat(parts).toString("base64url");
  expect(open(text, PURPOSE, KEY)).toEqual(CONTENT);
});

test("uses a new nonce for every seal", () => {
  const nonces = Array.from({ length: 100 }, () =>
    Buffer.from(seal(CONTENT, PURPOSE, KEY).slice(HEADER.length), "base64url")
      .subarray(0, NONCE_BYTES)
      .toString("hex"),
  );
  expect(new Set(nonces).size).toBe(nonces.length);
});

describe("refuses a changed file and a wrong key", () => {
  test("every changed bit at every position", () => {
    for (let position = 0; position < SEALED.length; position += 1) {
      for (let bit = 0; bit < 8; bit += 1) {
        const bytes = Buffer.from(SEALED);
        bytes.writeUInt8(bytes.readUInt8(position) ^ (1 << bit), position);
        expect(() => open(bytes.toString(), PURPOSE, KEY)).toThrow(SealError);
      }
    }
  });

  test("a text that is cut at any length, also to nothing", () => {
    for (let length = 0; length < SEALED.length; length += 1) {
      expect(() => open(SEALED.slice(0, length), PURPOSE, KEY)).toThrow(SealError);
    }
  });

  test.each([
    ["another key", SEALED, PURPOSE, newKey()],
    ["a key that is too short", SEALED, PURPOSE, randomBytes(16).toString("base64")],
    ["no key", SEALED, PURPOSE, ""],
    ["another purpose", SEALED, "other-purpose", KEY],
    ["an unknown version", SEALED.replace(".v1.", ".v2."), PURPOSE, KEY],
    ["an unknown algorithm", SEALED.replace("A256GCM", "A128GCM"), PURPOSE, KEY],
    ["added text", `${SEALED}\n`, PURPOSE, KEY],
    ["an empty text", "", PURPOSE, KEY],
    ["a text of another kind", MARKER, PURPOSE, KEY],
  ])("%s", (_name, text, purpose, key) => {
    expect(refusal(() => open(text, purpose, key))).toBe(refusal(() => open("", PURPOSE, KEY)));
  });

  test("a key of the wrong length seals nothing", () => {
    refusal(() => seal(CONTENT, PURPOSE, randomBytes(31).toString("base64")));
  });
});
