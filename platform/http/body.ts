import "server-only";
import { ProblemError } from "./problem";

const KB = 1_024;
/** Architecture §8. */
export const BODY_LIMIT = 64 * KB;
export const WEBHOOK_BODY_LIMIT = 5 * KB * KB;

/** Refuses every type but `application/json`, so that a form of another site is never read. */
export function requireJsonType(headers: Headers): void {
  const type = headers.get("content-type")?.split(";")[0]?.trim().toLowerCase();
  if (type !== "application/json") throw new ProblemError("unsupported_media_type");
}

/**
 * Reads at most `limit` bytes. The bytes that arrive are counted, because `Content-Length` can be
 * missing or wrong. It only allows an earlier refusal.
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

  const chunks: Uint8Array[] = [];
  let size = 0;
  for (;;) {
    const { done, value } = await readPart(reader);
    if (done) return Buffer.concat(chunks, size);
    size += value.byteLength;
    if (size > limit) throw refuse();
    chunks.push(value);
  }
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
