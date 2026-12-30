const ORIGIN = "http://localhost";

/** A request with a JSON body. A text is sent as it is. */
export function jsonRequest(path: string, body: unknown, headers: Record<string, string> = {}) {
  return new Request(new URL(path, ORIGIN), {
    method: "POST",
    headers: { "Content-Type": "application/json", ...headers },
    body: typeof body === "string" ? body : JSON.stringify(body),
  });
}

/**
 * A request whose body arrives in parts and has no Content-Length, like a chunked one. `sent()` tells
 * how many parts were asked for, and `isCancelled()` whether the reader gave up.
 */
export function chunkedRequest(
  path: string,
  part: Uint8Array,
  { parts = Infinity, headers = {} }: { parts?: number; headers?: Record<string, string> } = {},
) {
  let sent = 0;
  let isCancelled = false;
  const body = new ReadableStream<Uint8Array>(
    {
      pull(controller) {
        if (sent >= parts) return controller.close();
        sent += 1;
        controller.enqueue(part);
      },
      cancel() {
        isCancelled = true;
      },
    },
    { highWaterMark: 0 },
  );
  const request = new Request(new URL(path, ORIGIN), {
    method: "POST",
    headers: { "Content-Type": "application/json", ...headers },
    body,
    duplex: "half",
  } as RequestInit);
  return { request, sent: () => sent, isCancelled: () => isCancelled };
}
