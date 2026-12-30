import "server-only";
import { ProblemError } from "./problem";

const KB = 1_024;
/** Architecture §8. */
export const BODY_LIMIT = 64 * KB;
export const WEBHOOK_BODY_LIMIT = 5 * KB * KB;
const FIRST_BUFFER = 16 * KB;

const SECOND_MS = 1_000;
/** For the whole body, so that a sender that stops or drips keeps nothing open for long. */
export const BODY_TIMEOUT_MS = 10 * SECOND_MS;
/** Nobody has checked these senders yet. Together their bodies hold at most 8 times 5 MB. */
export const MAX_WEBHOOK_READS = 8;

/** Refuses every type but `application/json`, so that a form of another site is never read. */
export function requireJsonType(headers: Headers): void {
  const type = headers.get("content-type")?.split(";")[0]?.trim().toLowerCase();
  if (type !== "application/json") throw new ProblemError("unsupported_media_type");
}

/**
 * Reads at most `limit` bytes. The bytes that arrive are counted, because `Content-Length` can be
 * missing or wrong. It only allows an earlier refusal. The parts are copied and not kept: 5 MB can
 * come in 5 million parts, and each one would be an object.
 *
 * It ends after `BODY_TIMEOUT_MS`, or with the reason of `stop` if the caller aborts that.
 */
export async function readBody(
  request: Request,
  limit: number,
  stop = new AbortController(),
): Promise<Uint8Array> {
  const reader = request.body?.getReader();
  if (!reader) return new Uint8Array();

  const { signal } = stop;
  // Not awaited: the answer must not depend on the sender. A failed cancel has no effect on it.
  signal.addEventListener("abort", () => void reader.cancel().catch(() => {}));
  const timer = setTimeout(
    // Half of a body is all there is, as after a broken connection.
    () => stop.abort(new ProblemError("malformed_json", { closesConnection: true })),
    BODY_TIMEOUT_MS,
  );
  try {
    if (Number(request.headers.get("content-length")) > limit) {
      throw new ProblemError("payload_too_large");
    }
    return await readParts(reader, limit, signal);
  } catch (error) {
    stop.abort(error);
    throw error;
  } finally {
    clearTimeout(timer);
  }
}

async function readParts(
  reader: ReadableStreamDefaultReader<Uint8Array>,
  limit: number,
  signal: AbortSignal,
): Promise<Uint8Array> {
  let buffer = new Uint8Array(Math.min(FIRST_BUFFER, limit));
  let size = 0;
  for (;;) {
    const { done, value } = await readPart(reader);
    // The cancel ends a waiting read as if the body was complete, so this comes first.
    signal.throwIfAborted();
    if (done) return buffer.subarray(0, size);
    const newSize = size + value.byteLength;
    // Written so that a limit that is no number refuses too.
    if (!(newSize <= limit)) throw new ProblemError("payload_too_large");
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

/** The webhook bodies that are read now, the oldest first. */
const webhookReads = new Set<AbortController>();

/**
 * Reads the body of a sender that nobody has checked yet. When all places are taken, the oldest read
 * gives its place up, and not the new one: GitHub sends a delivery at once and never repeats it, so
 * the oldest is most likely a sender that stopped.
 */
export async function readWebhookBody(request: Request): Promise<Uint8Array> {
  const [oldest] = webhookReads;
  if (oldest && webhookReads.size >= MAX_WEBHOOK_READS) {
    webhookReads.delete(oldest);
    const retryAfterSeconds = BODY_TIMEOUT_MS / SECOND_MS;
    oldest.abort(new ProblemError("rate_limited", { retryAfterSeconds, closesConnection: true }));
  }

  const stop = new AbortController();
  webhookReads.add(stop);
  try {
    return await readBody(request, WEBHOOK_BODY_LIMIT, stop);
  } finally {
    webhookReads.delete(stop);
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
