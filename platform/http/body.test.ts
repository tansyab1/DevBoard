import { gzipSync } from "node:zlib";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { chunkedRequest, jsonRequest } from "@/tests/fixtures/http/requests";
import {
  BODY_LIMIT,
  BODY_TIMEOUT_MS,
  MAX_WEBHOOK_READS,
  parseJson,
  readBody,
  readWebhookBody,
  requireJsonType,
  WEBHOOK_BODY_LIMIT,
} from "./body";

const PATH = "/api/v1/imports";
const KB = 1_024;
const bytes = (text: string) => new TextEncoder().encode(text);
const post = (init: RequestInit) => new Request("http://localhost/", { method: "POST", ...init });

describe("readBody", () => {
  it("has the limits 64 KB and 5 MB", () => {
    expect(BODY_LIMIT).toBe(65_536);
    expect(WEBHOOK_BODY_LIMIT).toBe(5_242_880);
  });

  it("returns the bytes of a body of exactly the limit", async () => {
    const { request } = chunkedRequest(PATH, new Uint8Array(KB).fill(7), { parts: 64 });

    const body = await readBody(request, BODY_LIMIT);

    expect(body).toHaveLength(BODY_LIMIT);
    expect(new Set(body)).toEqual(new Set([7]));
  });

  it("refuses one byte more", async () => {
    await expect(readBody(post({ body: "x".repeat(11) }), 10)).rejects.toMatchObject({
      code: "payload_too_large",
    });
  });

  it("a body over 64 KB gives 413 and reading stops", async () => {
    const chunked = chunkedRequest(PATH, new Uint8Array(KB));

    await expect(readBody(chunked.request, BODY_LIMIT)).rejects.toMatchObject({
      code: "payload_too_large",
    });
    expect(chunked.sent()).toBe(65);
    expect(chunked.isCancelled()).toBe(true);
  });

  it("counts the bytes that arrive, not those that Content-Length promises", async () => {
    const chunked = chunkedRequest(PATH, new Uint8Array(KB), {
      headers: { "Content-Length": "5" },
    });

    await expect(readBody(chunked.request, BODY_LIMIT)).rejects.toMatchObject({
      code: "payload_too_large",
    });
    expect(chunked.sent()).toBe(65);
  });

  it("reads nothing when Content-Length is already too large", async () => {
    const chunked = chunkedRequest(PATH, new Uint8Array(KB), {
      headers: { "Content-Length": "65537" },
    });

    await expect(readBody(chunked.request, BODY_LIMIT)).rejects.toMatchObject({
      code: "payload_too_large",
    });
    expect(chunked.sent()).toBe(0);
  });

  it("keeps few buffers of its own, and no part of the sender, for 65,536 parts of one byte", async () => {
    const part = new Uint8Array(1);
    let sent = 0;
    const body = new ReadableStream<Uint8Array>(
      {
        pull(controller) {
          if (sent === BODY_LIMIT) return controller.close();
          // The same object each time: a reader that keeps the parts would see only the last value.
          part[0] = sent % 251;
          sent += 1;
          controller.enqueue(part);
        },
      },
      { highWaterMark: 0 },
    );
    const request = post({ body, duplex: "half" } as RequestInit);
    const sizes: number[] = [];
    const Original = Uint8Array;
    vi.stubGlobal(
      "Uint8Array",
      class extends Original {
        constructor(size: number) {
          super(size);
          // A view of an existing buffer comes through here too, and allocates nothing.
          if (typeof size === "number") sizes.push(size);
        }
      },
    );

    const read = await readBody(request, BODY_LIMIT);
    vi.unstubAllGlobals();

    expect(read).toHaveLength(BODY_LIMIT);
    expect(read.every((value, index) => value === index % 251)).toBe(true);
    expect(sizes.length).toBeLessThanOrEqual(10);
    expect(Math.max(...sizes)).toBeLessThanOrEqual(BODY_LIMIT);
    expect(sizes.reduce((sum, size) => sum + size, 0)).toBeLessThanOrEqual(2 * BODY_LIMIT);
  });

  it("allocates nothing for the length that a sender promises", async () => {
    const chunked = chunkedRequest(PATH, new Uint8Array(1), {
      parts: 1,
      headers: { "Content-Length": String(WEBHOOK_BODY_LIMIT) },
    });

    const read = await readBody(chunked.request, WEBHOOK_BODY_LIMIT);

    expect(read).toHaveLength(1);
    expect(read.buffer.byteLength).toBeLessThanOrEqual(16 * KB);
  });

  it("reads nothing for a limit that is no number", async () => {
    await expect(readBody(post({ body: "x" }), Number.NaN)).rejects.toMatchObject({
      code: "payload_too_large",
    });
  });

  it("does not wait for a sender that never ends its stream after the limit", async () => {
    const body = new ReadableStream<Uint8Array>({
      pull: (controller) => controller.enqueue(new Uint8Array(KB)),
      cancel: () => new Promise<void>(() => {}),
    });
    const request = post({ body, duplex: "half" } as RequestInit);

    await expect(readBody(request, BODY_LIMIT)).rejects.toMatchObject({
      code: "payload_too_large",
    });
  });

  it("returns no bytes without a body", async () => {
    expect(await readBody(post({}), BODY_LIMIT)).toHaveLength(0);
  });

  it("treats a body that breaks off as malformed", async () => {
    const body = new ReadableStream({ pull: (controller) => controller.error(new Error("reset")) });
    const request = post({ body, duplex: "half" } as RequestInit);

    await expect(readBody(request, BODY_LIMIT)).rejects.toMatchObject({ code: "malformed_json" });
  });
});

/** A request whose sender only sends what the test tells it to. */
function openRequest() {
  let sender!: ReadableStreamDefaultController<Uint8Array>;
  const cancel = vi.fn();
  const body = new ReadableStream<Uint8Array>({
    start(controller) {
      sender = controller;
    },
    cancel,
  });
  const request = post({ body, duplex: "half" } as RequestInit);
  return { request, cancel, sender };
}

/** Lets everything run that waits for no timer. */
const settle = () => vi.advanceTimersByTimeAsync(0);

describe("the time limit of a body", () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  it("is 10 seconds", () => {
    expect(BODY_TIMEOUT_MS).toBe(10_000);
  });

  it.each([
    ["readBody", (request: Request) => readBody(request, BODY_LIMIT)],
    ["readWebhookBody", readWebhookBody],
  ])("ends %s for a sender that stops, and closes the connection", async (_, read) => {
    const { request, cancel, sender } = openRequest();
    const ended = vi.fn();
    const failure = read(request).catch((error: unknown) => error);
    void failure.then(ended);
    sender.enqueue(bytes("{"));

    await vi.advanceTimersByTimeAsync(BODY_TIMEOUT_MS - 1);
    expect(ended).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(1);

    expect(await failure).toMatchObject({ code: "malformed_json", closesConnection: true });
    expect(cancel).toHaveBeenCalledOnce();
  });

  it("covers the whole body, so a sender that drips gets no more time", async () => {
    const { request, sender } = openRequest();
    const failure = readBody(request, BODY_LIMIT).catch((error: unknown) => error);

    for (let second = 0; second < 9; second += 1) {
      sender.enqueue(bytes(" "));
      await vi.advanceTimersByTimeAsync(1_000);
    }
    await vi.advanceTimersByTimeAsync(1_000);

    expect(await failure).toMatchObject({ code: "malformed_json" });
  });

  it("leaves no timer behind, also after a refusal", async () => {
    await readBody(post({ body: "{}" }), BODY_LIMIT);
    await readBody(post({ body: "{}" }), 1).catch(() => {});

    expect(vi.getTimerCount()).toBe(0);
  });
});

describe("webhook bodies that are read at the same time", () => {
  const start = () => {
    const opened = openRequest();
    const ended = vi.fn();
    const result = readWebhookBody(opened.request).catch((error: unknown) => error);
    void result.then(ended);
    return { ...opened, ended, result };
  };
  const startMany = (count: number) => Array.from({ length: count }, start);

  beforeEach(() => {
    vi.useFakeTimers();
  });
  /** Ends every read that a test left open, so that the next test starts with free places. */
  afterEach(async () => {
    await vi.advanceTimersByTimeAsync(BODY_TIMEOUT_MS);
    vi.useRealTimers();
  });

  it("are 8 at most: a new one takes the place of the oldest, which gets 429", async () => {
    expect(MAX_WEBHOOK_READS).toBe(8);
    const [oldest, ...others] = startMany(MAX_WEBHOOK_READS);
    await settle();
    expect(oldest?.ended).not.toHaveBeenCalled();

    const newest = start();
    await settle();

    expect(await oldest?.result).toMatchObject({
      code: "rate_limited",
      retryAfterSeconds: 10,
      closesConnection: true,
    });
    expect(oldest?.cancel).toHaveBeenCalledOnce();
    for (const read of [...others, newest]) expect(read.ended).not.toHaveBeenCalled();
  });

  it("so senders that stop cannot keep a whole delivery out", async () => {
    startMany(3 * MAX_WEBHOOK_READS);

    expect(await readWebhookBody(post({ body: "{}" }))).toEqual(bytes("{}"));
  });

  it.each<[string, (read: ReturnType<typeof start>) => unknown]>([
    ["is complete", ({ sender }) => sender.close()],
    ["breaks off", ({ sender }) => sender.error(new Error("reset"))],
    ["is too large", ({ sender }) => sender.enqueue(new Uint8Array(WEBHOOK_BODY_LIMIT + 1))],
    ["takes too long", () => vi.advanceTimersByTimeAsync(BODY_TIMEOUT_MS)],
  ])("gives its place back when a body %s", async (_, end) => {
    const first = start();
    await end(first);
    await settle();
    expect(first.ended).toHaveBeenCalledOnce();

    const reads = startMany(MAX_WEBHOOK_READS);
    await settle();

    for (const { ended } of reads) expect(ended).not.toHaveBeenCalled();
  });

  it("gives the place of an ended read back only once", async () => {
    startMany(MAX_WEBHOOK_READS + 1);
    await settle();
    const [second] = startMany(1);
    await settle();

    expect(second?.ended).not.toHaveBeenCalled();
    const more = startMany(MAX_WEBHOOK_READS - 1);
    await settle();
    expect(second?.ended).not.toHaveBeenCalled();
    for (const { ended } of more) expect(ended).not.toHaveBeenCalled();
  });

  it("do not count other bodies", async () => {
    const [oldest] = startMany(MAX_WEBHOOK_READS);

    await readBody(post({ body: "{}" }), BODY_LIMIT);
    await settle();

    expect(oldest?.ended).not.toHaveBeenCalled();
  });
});

describe("requireJsonType", () => {
  it.each(["application/json", "Application/JSON", "application/json; charset=utf-8"])(
    "accepts %s",
    (type) => {
      expect(() => requireJsonType(new Headers({ "Content-Type": type }))).not.toThrow();
    },
  );

  it.each([
    "application/x-www-form-urlencoded",
    "multipart/form-data; boundary=x",
    "text/plain",
    "text/plain; application/json",
    "application/jsonp",
    "application/problem+json",
    "application/json, text/plain",
    "",
  ])("refuses '%s'", (type) => {
    expect(() => requireJsonType(new Headers({ "Content-Type": type }))).toThrow(
      expect.objectContaining({ code: "unsupported_media_type" }),
    );
  });

  it("refuses a missing type", () => {
    expect(() => requireJsonType(new Headers())).toThrow(
      expect.objectContaining({ code: "unsupported_media_type" }),
    );
  });
});

describe("parseJson", () => {
  it("returns the value, also of other scripts", async () => {
    const request = jsonRequest(PATH, { name: "Tiếng Việt 日本語" });

    expect(parseJson(await readBody(request, BODY_LIMIT))).toEqual({ name: "Tiếng Việt 日本語" });
  });

  it.each([
    ["an empty body", bytes("")],
    ["text", bytes("scope=all")],
    ["an open object", bytes('{"scope":')],
    ["a trailing comma", bytes('{"scope":"all",}')],
    ["two values", bytes("{}{}")],
    ["NaN", bytes('{"appCount":NaN}')],
    ["bytes that are not UTF-8", Uint8Array.from([0x22, 0xff, 0xfe, 0x22])],
    ["a compressed body", gzipSync("{}")],
  ])("refuses %s", (_, body) => {
    expect(() => parseJson(body)).toThrow(expect.objectContaining({ code: "malformed_json" }));
  });

  it("reads 30,000 nested lists without a crash", () => {
    expect(parseJson(bytes("[".repeat(30_000) + "]".repeat(30_000)))).toBeInstanceOf(Array);
  });
});
