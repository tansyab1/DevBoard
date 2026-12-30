import { describe, expect, test, vi } from "vitest";
import { createLogger, setLogLevel, type LogFields } from "./logger";

const MARKER = "marker";

function capture() {
  const lines: string[] = [];
  const logger = createLogger((line) => lines.push(line));
  const entries = () => lines.map((line) => JSON.parse(line) as Record<string, unknown>);
  const entryOf = (fields: LogFields) => {
    logger.info("test entry", fields);
    return entries().at(-1) ?? {};
  };
  return { logger, lines, entries, entryOf };
}

describe("a log line", () => {
  test("is one JSON object with level, time, message and fields, and no host name", () => {
    const { logger, lines, entries } = capture();

    logger.info("request finished", { method: "GET", route: "/apps/[owner]/[repo]", status: 200 });

    expect(lines).toHaveLength(1);
    expect(entries()[0]).toEqual({
      level: "info",
      time: expect.stringMatching(/^\d{4}-\d\d-\d\dT[\d:.]+Z$/) as string,
      msg: "request finished",
      method: "GET",
      route: "/apps/[owner]/[repo]",
      status: 200,
    });
  });

  test.each(["debug", "info", "warn", "error", "fatal", "audit"] as const)(
    "has the level %s",
    (level) => {
      const { logger, entries } = capture();
      logger[level]("test entry");
      // `debug` is below the default level.
      expect(entries().map((entry) => entry.level)).toEqual(level === "debug" ? [] : [level]);
    },
  );

  test("carries the fields of its child logger", () => {
    const { logger, entries } = capture();
    const child = logger.child({ requestId: "r", jobId: 1 }).child({ appId: 2 });

    child.info("test entry", { jobId: 3 });
    logger.info("test entry");

    expect(entries()[0]).toMatchObject({ requestId: "r", jobId: 3, appId: 2 });
    expect(entries()[1]).not.toHaveProperty("requestId");
  });

  test("refuses a message that is not a constant", () => {
    const { logger, lines } = capture();
    const name = MARKER as string;
    // @ts-expect-error A message is a constant, so it cannot carry data.
    logger.info(name);
    // @ts-expect-error The same for a template.
    logger.info(`app ${name}`);
    // @ts-expect-error Objects are not fields.
    logger.info("test entry", { user: { login: MARKER } });
    expect(lines).toHaveLength(3);
  });

  test("cleans the message too", () => {
    const { logger, lines } = capture();
    logger.info("token ghs_f4kef4kef4ke\nforged");
    expect(lines[0]).not.toContain("f4ke");
    expect(lines[0]?.trimEnd()).not.toMatch(/\n|\\n/);
  });
});

describe("field names", () => {
  test.each([
    "authorization",
    "Cookie",
    "set-cookie",
    "token",
    "accessToken",
    "clientSecret",
    "key",
    "api_key",
    "password",
    "x-hub-signature-256",
    "sessionId",
    "csrf",
    "dsn",
    "DB_PWD",
    "dbPass",
    "auth",
    "basic-auth",
    "passphrase",
  ])("redacts the value of %s", (name) => {
    expect(capture().entryOf({ [name]: MARKER })[name]).toBe("[redacted]");
    expect(capture().entryOf({ [name]: 12345 })[name]).toBe("[redacted]");
  });

  test.each([
    ...["url", "path", "query", "Referer", "referrer", "headers", "body", "message"],
    ...["requestUrl", "originalUrl", "searchQuery", "requestURL", "DATABASE_URL", "file_path"],
    ...["request-path", "HTTPHeaders", "path-name"],
  ])("withholds %s, which may hold names and search text", (name) => {
    expect(capture().entryOf({ [name]: MARKER })[name]).toBe("[withheld]");
  });

  test("keeps the names that the code needs", () => {
    const fields = {
      method: "GET",
      route: "/apps/[owner]/[repo]",
      status: 200,
      durationMs: 12,
      requestId: "0198f2a4-7c1e-7d5a-9b3c-2f6e8a1d4c70",
      jobId: 1,
      appId: 2,
      "x-github-request-id": "C0DE:1",
      event: "sign_in_refused",
      reason: "not_owner",
      group: "write",
      author: "internal",
      passed: 3,
      queryCount: 4,
      _: 5,
    };
    expect(capture().entryOf(fields)).toMatchObject(fields);
  });

  test("cannot replace level, time or message, or carry text", () => {
    const { lines, entryOf } = capture();
    const entry = entryOf({ level: MARKER, time: MARKER, msg: MARKER, "a b\n": MARKER });
    expect(entry).toMatchObject({ level: "info", msg: "test entry" });
    expect(lines[0]).not.toContain(MARKER);
  });
});

describe("field values", () => {
  test.each([
    ["ghs_f4kef4kef4kef4ke", "[redacted]"],
    ["is ghu_f4kef4kef4kef4ke.", "is [redacted]."],
    ["ghr_f4ke-f4ke.f4ke", "[redacted]"],
    ["GHP_f4kef4ke", "[redacted]"],
    ["github_pat_f4ke_f4ke", "[redacted]"],
    ["Bearer f4kef4ke", "[redacted]"],
    ["Basic f4kef4ke==", "[redacted]"],
    ["eyJhbGciOiJub25lIn0.eyJmNGtlIjoxfQ.f4ke", "[redacted]"],
    ["a -----BEGIN RSA PRIVATE KEY-----\nf4ke", "a [redacted]"],
    ["to postgres://u:f4ke@db:5432/x now", "to [address withheld] now"],
    ["https://github.com/f4ke/f4ke?code=f4ke", "[address withheld]"],
    ["postgres://devboard_app:f4 ke@db:5432/devboard now", "[address withheld] now"],
    ["a://b postgres://u:f4 k@e@db/x", "[address withheld]"],
    ["for client_secret=f4ke&code=f4ke", "for client_[redacted]"],
    ["Cookie: name=f4ke; other=f4ke", "[redacted]"],
    ["Authorization: token f4ke", "[redacted]"],
    ['{"accessToken": "f4ke"}', '{"access[redacted]'],
    ["host=db password=f4 ke dbname=x", "host=db [redacted]"],
    ["DB_PWD = f4ke", "DB_[redacted]"],
    ["api_key:f4ke", "api_[redacted]"],
    ["author: x, passed: 3, the token is missing", "author: x, passed: 3, the token is missing"],
  ])("cleans %j", (value, expected) => {
    expect(capture().entryOf({ detail: value }).detail).toBe(expected);
  });

  test("line breaks and control characters cannot start a new entry", () => {
    const { lines, entryOf } = capture();
    const breaks = ["\n", "\r\n", "\u2028", "\u2029", "\u0085", "\u001b[2K", "\u0000", "\u202e"];
    entryOf({ detail: `a${breaks.join('{"level":"fatal"}')}b` });
    expect(lines).toHaveLength(1);
    expect(lines[0]?.trimEnd()).not.toMatch(/[\p{Cc}\p{Cf}\u2028\u2029]|\\[nru]/u);
  });

  test("withholds long text instead of cutting it, because a cut can hide a secret from the rules", () => {
    const value = `postgres://u:${"f4ke".repeat(1_000_000)}@db/x`;
    expect(capture().entryOf({ detail: value }).detail).toBe("[long text withheld]");
  });

  test.each([
    ...["a-", "a.", "eyJ.", "ghs_", "://", "bearer ", "-----BEGIN"],
    ...["token", "token ", "a://b ", "a://@ ", "pass_", "key-"],
  ])("handles many repetitions of %j quickly", (part) => {
    const start = performance.now();
    capture().entryOf({ detail: part.repeat(4_000 / part.length) });
    expect(performance.now() - start).toBeLessThan(500);
  });

  test("keeps numbers, booleans and null, prints bigint, and leaves undefined out", () => {
    const entry = capture().entryOf({ a: 1, b: true, c: null, d: 5n, e: undefined });
    expect(entry).toMatchObject({ a: 1, b: true, c: null, d: "5" });
    expect(entry).not.toHaveProperty("e");
  });

  test("withholds everything that is not a plain value", () => {
    const circular: Record<string, unknown> = { login: MARKER };
    circular.self = circular;
    const hostile = {
      a: circular,
      b: [MARKER],
      c: new Map([[MARKER, 1]]),
      d: () => MARKER,
      e: Symbol(MARKER),
      f: { toJSON: () => MARKER },
    } as unknown as LogFields;
    const entry = capture().entryOf(hostile);
    for (const name of ["a", "b", "c", "d", "e", "f"]) expect(entry[name]).toBe("[withheld]");
  });

  test("serialises an error under any name", () => {
    const { lines, entryOf } = capture();
    const failure = new RangeError(MARKER) as unknown as string;
    expect(entryOf({ failure }).failure).toMatchObject({ class: "RangeError" });
    expect(lines[0]).not.toContain(MARKER);
  });

  test.each([
    [new TypeError(MARKER), "TypeError"],
    [MARKER, "string"],
    [undefined, "undefined"],
  ])("serialises any thrown value as err: %s", (thrown, name) => {
    const { logger, lines, entries } = capture();
    logger.error("job failed", { jobId: 1 }, thrown);
    expect(entries()[0]).toMatchObject({ jobId: 1, err: { class: name } });
    expect(lines[0]).not.toContain(MARKER);
  });

  test("serialises an error that was passed in place of the fields", () => {
    const entry = capture().entryOf(new TypeError(MARKER) as unknown as LogFields);
    expect(entry.err).toMatchObject({ class: "TypeError" });
  });

  test.each([MARKER, 1, true, null, [MARKER], () => MARKER, Symbol(MARKER)])(
    "withholds fields that are no object, and never throws: %s",
    (fields) => {
      const { logger, lines, entries } = capture();
      logger.info("test entry", fields as unknown as LogFields);
      logger.child(fields as unknown as LogFields).info("test entry");
      expect(entries()).toHaveLength(2);
      for (const entry of entries()) expect(entry).toMatchObject({ msg: "test entry" });
      for (const entry of entries()) expect(entry).not.toHaveProperty("0");
      expect(lines.join("")).not.toContain(MARKER);
    },
  );

  test.each([[{ login: MARKER }], [undefined], [new Error(MARKER)], [Symbol(MARKER)]])(
    "withholds a message that is no text, and never throws",
    (message) => {
      const { logger, lines, entries } = capture();
      logger.info(message as unknown as "constant");
      expect(entries()[0]).toMatchObject({ level: "info", msg: "[withheld]" });
      expect(lines[0]).not.toContain(MARKER);
    },
  );

  test("getters and proxies that throw lose their field only", () => {
    const trap = () => {
      throw new Error(MARKER);
    };
    const { lines, entryOf } = capture();
    const fields = Object.defineProperty({ ok: 1 }, "bad", { get: trap, enumerable: true });
    expect(entryOf(fields)).toMatchObject({ ok: 1, bad: "[withheld]" });
    entryOf(new Proxy({}, { get: trap, ownKeys: trap }));
    expect(lines).toHaveLength(2);
    expect(lines.join("")).not.toContain(MARKER);
  });
});

describe("the logger of the process", () => {
  test("has one level for every copy of the module, as Next.js bundles more than one", async () => {
    const levelOf = () =>
      (globalThis as Record<symbol, { level: string } | undefined>)[
        Symbol.for("devboard.logging.output")
      ]?.level;
    vi.resetModules();
    const copy = await import("./logger");

    setLogLevel("error");
    expect(levelOf()).toBe("error");
    copy.setLogLevel("info");
    expect(levelOf()).toBe("info");
  });
});
