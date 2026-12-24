import { runInNewContext } from "node:vm";
import { describe, expect, test } from "vitest";
import { isErrorLike, serialiseError } from "./serialiser";

const MARKER = "marker-owner/marker-repo";
const GITHUB_TOKENS = ["ghs_", "ghu_", "ghr_"].map((prefix) => `${prefix}${"f4ke".repeat(9)}`);

/** An error with extra own properties, as libraries make them. */
const errorWith = (properties: object, message = MARKER) =>
  Object.assign(new Error(message), properties);

const printed = (value: unknown) => JSON.stringify(serialiseError(value));

describe("serialiseError", () => {
  test("drops message, cause and query parameters", () => {
    const error = errorWith({
      cause: new Error(`cause ${MARKER}`),
      params: [MARKER],
      query: `select '${MARKER}'`,
      request: {
        url: `https://api.github.com/repos/${MARKER}`,
        headers: { authorization: MARKER },
      },
      detail: `Key (name)=(${MARKER}) already exists.`,
    });

    expect(Object.keys(serialiseError(error))).toEqual(["class", "frames"]);
    expect(printed(error)).not.toContain("marker");
  });

  test("keeps class, code and frames", () => {
    const error = Object.assign(new TypeError(MARKER), { code: "ECONNREFUSED", status: 502 });

    const result = serialiseError(error);

    expect(result).toMatchObject({ class: "TypeError", code: "ECONNREFUSED", status: 502 });
    expect(result.frames[0]).toMatch(/^platform\/logging\/serialiser\.test\.ts:\d+:\d+$/);
  });

  test.each(GITHUB_TOKENS)("redacts ghs_, ghu_ and ghr_ in every property: %s", (token) => {
    const error = errorWith({ name: token, code: token, status: token, constraint: token }, token);

    expect(printed(error)).not.toContain(token.slice(0, 8));
    expect(serialiseError(error).class).toBe("Error");
  });

  test("finds SQLSTATE and constraint name of a wrapped database error", () => {
    class DatabaseError extends Error {}
    const database = Object.assign(new DatabaseError(MARKER), {
      name: "error",
      code: "23505",
      constraint: "apps_full_name_key",
    });
    const wrapped = new Error(`Failed query: ${MARKER}`, { cause: database });

    expect(serialiseError(wrapped)).toMatchObject({
      class: "Error",
      sqlState: "23505",
      constraint: "apps_full_name_key",
    });
    expect(serialiseError(database).class).toBe("DatabaseError");
    expect(printed(wrapped)).not.toContain("marker");
  });

  test("keeps a constraint only when it is a plain name of a database error", () => {
    expect(serialiseError(errorWith({ constraint: "apps_key" }))).not.toHaveProperty("constraint");
    expect(
      serialiseError(errorWith({ code: "23505", constraint: `x ${MARKER}` })),
    ).not.toHaveProperty("constraint");
  });

  test.each([
    { code: "MARKER" },
    { code: "ABCDE" },
    { code: 42 },
    { status: "404" },
    { status: 42 },
    { status: 1000 },
    { status: 404.5 },
  ])("drops a code or status that is not on the list: %j", (properties) => {
    expect(Object.keys(serialiseError(errorWith(properties)))).toEqual(["class", "frames"]);
  });

  test("reads statusCode and the deprecation codes of Node.js", () => {
    expect(serialiseError(errorWith({ statusCode: 404 })).status).toBe(404);
    expect(serialiseError(errorWith({ code: "DEP0123" })).code).toBe("DEP0123");
  });

  test("describes thrown values that are not errors without quoting them", () => {
    expect(serialiseError(MARKER)).toEqual({ class: "string", frames: [] });
    expect(serialiseError(undefined)).toEqual({ class: "undefined", frames: [] });
    expect(serialiseError(null)).toEqual({ class: "object", frames: [] });
    expect(serialiseError({ message: MARKER, stack: 1 })).toEqual({ class: "Error", frames: [] });
  });
});

describe("frames", () => {
  const withStack = (message: string, stack: unknown) => {
    const error = new Error(message);
    Object.defineProperty(error, "stack", { value: stack });
    return serialiseError(error).frames;
  };
  const cwd = process.cwd();

  test("holds places only, relative to the installation", () => {
    const frames = withStack(
      "m",
      [
        "Error: m",
        `    at Object.${MARKER} [as ${MARKER}] (${cwd}/app/(owner)/page.tsx:1:2)`,
        `    at async file://${cwd}/worker/main.ts:3:4`,
        "    at process.processTicksAndRejections (node:internal/process/task_queues:105:5)",
        "    at query (/srv/x/node_modules/.pnpm/pg@8/node_modules/pg/lib/client.js:5:6)",
        "    at other (/home/marker/secret/file.js:7:8)",
        "    at new Promise (<anonymous>)",
        "    at fetch (https://example.com/marker?code=marker:9:9)",
        "    at load (/srv/marker.js?code=marker:9:9)",
      ].join("\n"),
    );

    expect(frames).toEqual([
      "app/(owner)/page.tsx:1:2",
      "worker/main.ts:3:4",
      "node:internal/process/task_queues:105:5",
      "node_modules/pg/lib/client.js:5:6",
      "file.js:7:8",
    ]);
  });

  test("are not taken from a message that looks like a stack", () => {
    const forged = `x\n    at ${MARKER} (${cwd}/${MARKER}:1:1)`;

    const error = new Error(forged);

    expect(serialiseError(error).frames.length).toBeGreaterThan(0);
    expect(printed(error)).not.toContain("marker");
  });

  test("are withheld when the message changed after the stack was made", () => {
    const error = new Error(`x\n    at ${MARKER} (${cwd}/${MARKER}:1:1)`);
    // V8 writes the text of the stack when it is first read.
    expect(error.stack).toContain(MARKER);
    error.message = "changed";
    expect(serialiseError(error).frames).toEqual([]);
    error.message = "";
    expect(serialiseError(error).frames).toEqual([]);
  });

  test("work for an error without a message", () => {
    expect(serialiseError(new Error()).frames.length).toBeGreaterThan(0);
    expect(withStack("", "Error")).toEqual([]);
  });

  test("are limited in number and length", () => {
    const long = `    at f (/${"a".repeat(5_000)}:1:1)`;
    const many = Array.from({ length: 500 }, () => "    at f (/srv/a.js:1:1)");
    expect(withStack("m", ["Error: m", long, ...many].join("\n")).length).toBeLessThanOrEqual(20);
    expect(withStack("m", `Error: m\n${long}`)).toEqual([]);
  });

  test("are empty for a stack that is not text", () => {
    expect(withStack("m", { marker: MARKER })).toEqual([]);
  });
});

describe("hostile errors", () => {
  test("circular causes end", () => {
    const first = new Error("a");
    const second = new Error("b", { cause: first });
    first.cause = second;
    expect(serialiseError(first).class).toBe("Error");
  });

  test("getters and proxies that throw give a safe result", () => {
    const trap = () => {
      throw new Error(MARKER);
    };
    const getters = new Error("m");
    for (const key of ["name", "message", "stack", "code", "status", "cause", "constructor"]) {
      Object.defineProperty(getters, key, { get: trap });
    }
    const proxy = new Proxy({}, { get: trap, has: trap, getPrototypeOf: trap, ownKeys: trap });

    expect(serialiseError(getters)).toEqual({ class: "Error", frames: [] });
    expect(serialiseError(proxy)).toEqual({ class: "Error", frames: [] });
    expect(isErrorLike(proxy)).toBe(false);
  });

  test("a huge message is handled quickly", () => {
    const start = performance.now();
    const result = printed(new Error(`${MARKER}\n    at `.repeat(500_000)));
    expect(result).not.toContain("marker");
    expect(performance.now() - start).toBeLessThan(2_000);
  });
});

describe("isErrorLike", () => {
  test("knows errors of another realm, DOMException and objects with a stack", () => {
    expect(isErrorLike(runInNewContext("new Error('x')"))).toBe(true);
    expect(isErrorLike(new DOMException("x", "AbortError"))).toBe(true);
    expect(isErrorLike({ stack: "Error: x" })).toBe(true);
  });

  test.each(["text", 1, null, undefined, {}, []])("refuses %j", (value) => {
    expect(isErrorLike(value)).toBe(false);
  });
});
