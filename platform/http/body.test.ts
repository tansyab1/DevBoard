import { gzipSync } from "node:zlib";
import { describe, expect, it } from "vitest";
import { chunkedRequest, jsonRequest } from "@/tests/fixtures/http/requests";
import { BODY_LIMIT, parseJson, readBody, requireJsonType, WEBHOOK_BODY_LIMIT } from "./body";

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
