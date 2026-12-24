import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import { guardOutput } from "./console-guard";
import { createLogger } from "./logger";

const MARKER = "marker";
const EVENTS = ["uncaughtException", "unhandledRejection", "warning"] as const;
/** Methods of `console` that print nothing, or only move the cursor. */
const QUIET = ["clear", "groupEnd", "time", "timeStamp", "profile", "profileEnd", "context"];
const OWN_TESTS = ["assert"];

let lines: string[];
let written: string[];
let savedConsole: Partial<Console>;
let savedListeners: Map<string, NodeJS.UncaughtExceptionListener[]>;

beforeEach(() => {
  lines = [];
  written = [];
  savedConsole = { ...globalThis.console };
  savedListeners = new Map(
    EVENTS.map((event) => [event, process.listeners(event as "uncaughtException")]),
  );
  for (const event of EVENTS) process.removeAllListeners(event);
  const record = (chunk: unknown) => {
    written.push(String(chunk));
    return true;
  };
  vi.spyOn(process.stdout, "write").mockImplementation(record);
  vi.spyOn(process.stderr, "write").mockImplementation(record);
});

afterEach(() => {
  Object.assign(globalThis.console, savedConsole);
  for (const event of EVENTS) {
    process.removeAllListeners(event);
    for (const listener of savedListeners.get(event) ?? []) {
      process.on(event as "uncaughtException", listener);
    }
  }
});

const guard = (exitOnCrash = false) =>
  guardOutput(
    createLogger((line) => lines.push(line), "debug"),
    { exitOnCrash },
  );
const entries = () => lines.map((line) => JSON.parse(line) as Record<string, unknown>);
/** Calls a listener directly, because a real event would also reach Vitest. */
const send = (event: (typeof EVENTS)[number], value: unknown) => {
  for (const listener of process.listeners(event as "uncaughtException")) {
    listener(value as Error, "uncaughtException");
  }
};

describe("console", () => {
  const output = globalThis.console;
  const methods = Object.entries(output).flatMap(([name, value]) =>
    typeof value === "function" &&
    !/^[A-Z_]/.test(name) &&
    !["createTask", ...QUIET, ...OWN_TESTS].includes(name)
      ? [name]
      : [],
  );

  test.each(methods)("console.%s prints a fixed notice instead of its text", (name) => {
    guard();
    output[name as "log"](MARKER, { login: MARKER });

    expect(entries()).toHaveLength(1);
    expect(entries()[0]).toMatchObject({ msg: "console output withheld" });
    expect([...lines, ...written].join("")).not.toContain(MARKER);
  });

  test("keeps the levels of error and warn", () => {
    guard();
    output.error(MARKER);
    output.warn(MARKER);
    expect(entries().map((entry) => entry.level)).toEqual(["error", "warn"]);
  });

  test("passes each error to the serialiser", () => {
    guard();
    output.error(`⨯ ${MARKER}`, new TypeError(MARKER), new RangeError(MARKER));
    expect(entries()).toMatchObject([
      { msg: "error on the console", err: { class: "TypeError" } },
      { msg: "error on the console", err: { class: "RangeError" } },
    ]);
    expect(lines.join("")).not.toContain(MARKER);
  });

  test("assert reports only a failed condition", () => {
    guard();
    output.assert(true, MARKER);
    expect(lines).toEqual([]);
    output.assert(false, MARKER);
    expect(entries()).toMatchObject([{ level: "error", msg: "console output withheld" }]);
  });
});

describe("events of the process", () => {
  test.each([
    ["uncaughtException", "uncaught exception", "error"],
    ["unhandledRejection", "unhandled rejection", "error"],
    ["warning", "process warning", "warn"],
  ] as const)("%s goes through the serialiser", (event, msg, level) => {
    const exit = vi.spyOn(process, "exit").mockReturnValue(undefined as never);
    guard();
    send(event, new TypeError(MARKER));
    expect(entries()).toMatchObject([{ msg, level, err: { class: "TypeError" } }]);
    expect([...lines, ...written].join("")).not.toContain(MARKER);
    expect(exit).not.toHaveBeenCalled();
  });

  test("replaces the listener of Node.js that prints the text of a warning", () => {
    const original = vi.fn();
    process.on("warning", original);
    guard();
    send("warning", new Error(MARKER));
    expect(original).not.toHaveBeenCalled();
  });

  test.each(["uncaughtException", "unhandledRejection"] as const)(
    "%s ends a process that asks for it",
    (event) => {
      const exit = vi.spyOn(process, "exit").mockReturnValue(undefined as never);
      guard(true);
      send(event, new Error(MARKER));
      expect(entries()).toHaveLength(1);
      expect(exit).toHaveBeenCalledExactlyOnceWith(1);
    },
  );
});
