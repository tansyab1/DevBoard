import "server-only";
import { ProblemError } from "./problem";

const KB = 1_024;
/** Architecture §8. */
export const BODY_LIMIT = 64 * KB;
export const WEBHOOK_BODY_LIMIT = 5 * KB * KB;
const FIRST_BUFFER = 16 * KB;

/** Refuses every type but `application/json`, so that a form of another site is never read. */
export function requireJsonType(headers: Headers): void {
  const type = headers.get("content-type")?.split(";")[0]?.trim().toLowerCase();
  if (type !== "application/json") throw new ProblemError("unsupported_media_type");
}

/**
 * Reads at most `limit` bytes. The bytes that arrive are counted, because `Content-Length` can be
 * missing or wrong. It only allows an earlier refusal. The parts are copied and not kept: 5 MB can
 * come in 5 million parts, and each one would be an object.
 */
export async function readBody(request: Request, limit: number): Promise<Uint8Array> {
  const reader = request.body?.getReader();
  if (!reader) return new Uint8Array();

  const refuse = () => {
    // Not awaited: the answer must not depend on the sender. A failed cancel has no effect on it.
    reader.cancel().catch(() => {});
    return new ProblemError("payload_too_large");
  };
  if (Number(request.headers.get("content-length")) > limit) throw refuse();

  let buffer = new Uint8Array(Math.min(FIRST_BUFFER, limit));
  let size = 0;
  for (;;) {
    const { done, value } = await readPart(reader);
    if (done) return buffer.subarray(0, size);
    const newSize = size + value.byteLength;
    // Written so that a limit that is no number refuses too.
    if (!(newSize <= limit)) throw refuse();
    if (newSize > buffer.byteLength) buffer = grown(buffer, newSize, limit);
    buffer.set(value, size);
    size = newSize;
  }
}

/** A larger copy. The size at least doubles, so few copies are made, and it never passes `limit`. */
function grown(buffer: Uint8Array, needed: number, limit: number): Uint8Array<ArrayBuffer> {
  const larger = new Uint8Array(Math.min(limit, Math.max(needed, 2 * buffer.byteLength)));
  larger.set(buffer);
  return larger;
}

async function readPart(reader: ReadableStreamDefaultReader<Uint8Array>) {
  try {
    return await reader.read();
  } catch (cause) {
    // The connection broke off, so half of a body is all there is.
    throw new ProblemError("malformed_json", { cause });
  }
}

/** The value of a JSON text in UTF-8. */
export function parseJson(body: Uint8Array): unknown {
  try {
    return JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(body));
  } catch (cause) {
    throw new ProblemError("malformed_json", { cause });
  }
}
