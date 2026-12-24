import { describe, expect, test, vi } from "vitest";
import { createLogger } from "./logger";
import { createSecurityEventRecorder, type SecurityEvent } from "./security-events";

const REQUEST_ID = "6f1d6c0e-3b52-4c7e-9a53-0d4f5f3f2a11";
const APP_ID = "0b0f8c1e-52a7-4f0e-8f7d-6a1c2f1b9d22";
const PRIVATE = ["marker-login", "marker-owner/marker-repo", "/apps/marker-owner/marker-repo"];

type Action = SecurityEvent["action"];
type Expected = Readonly<Record<string, string>>;

/** One example per type. The compiler refuses a missing or an additional type. */
const EXAMPLES: { [A in Action]: [Extract<SecurityEvent, { action: A }>, Expected] } = {
  sign_in_success: [
    { action: "sign_in_success", requestId: REQUEST_ID },
    { actor: "owner", result: "success" },
  ],
  sign_in_refusal: [
    { action: "sign_in_refusal", requestId: REQUEST_ID, reason: "other_account" },
    { actor: "unverified", result: "refused", reason: "other_account" },
  ],
  sign_out: [
    { action: "sign_out", requestId: REQUEST_ID, scope: "all", result: "success" },
    { actor: "owner", result: "success", scope: "all" },
  ],
  webhook_refusal: [
    { action: "webhook_refusal", requestId: REQUEST_ID, reason: "wrong_signature" },
    { actor: "unverified", result: "refused", reason: "wrong_signature" },
  ],
  csrf_refusal: [
    { action: "csrf_refusal", requestId: REQUEST_ID, reason: "cross_site" },
    { actor: "unverified", result: "refused", reason: "cross_site" },
  ],
  rate_limit_hit: [
    { action: "rate_limit_hit", requestId: REQUEST_ID, group: "auth" },
    { actor: "unverified", result: "refused", group: "auth" },
  ],
  purge: [
    { action: "purge", requestId: REQUEST_ID, appId: APP_ID, result: "success" },
    { actor: "owner", result: "success", appId: APP_ID },
  ],
  delete_all: [
    { action: "delete_all", requestId: REQUEST_ID, result: "failed" },
    { actor: "owner", result: "failed" },
  ],
};

function capture(level?: "fatal") {
  const lines: string[] = [];
  const record = createSecurityEventRecorder(createLogger((line) => lines.push(line), level));
  const entries = () => lines.map((line) => JSON.parse(line) as Record<string, unknown>);
  return { record, lines, entries };
}

/** What a caller could pass with a cast, or from JavaScript. */
const untyped = (value: unknown) => value as SecurityEvent;

describe("security events", () => {
  test("the eight types of architecture §8 and no other", () => {
    const { record, entries } = capture();

    for (const [event] of Object.values(EXAMPLES)) record(event);
    record(untyped({ action: "marker-login", requestId: REQUEST_ID }));

    const audited = entries().filter(({ level }) => level === "audit");
    expect(audited.map(({ action }) => action)).toEqual([
      "sign_in_success",
      "sign_in_refusal",
      "sign_out",
      "webhook_refusal",
      "csrf_refusal",
      "rate_limit_hit",
      "purge",
      "delete_all",
    ]);
  });

  test.each(Object.values(EXAMPLES))(
    "each event has time, actor, action and result: $action",
    (event, expected) => {
      const { record, entries } = capture();

      record(event);

      // The exact final line: a name that the logger redacts or withholds would fail here.
      expect(entries()).toEqual([
        {
          level: "audit",
          time: expect.stringMatching(/^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d\.\d{3}Z$/) as string,
          msg: "security event",
          action: event.action,
          requestId: REQUEST_ID,
          ...expected,
        },
      ]);
    },
  );

  test.each(Object.values(EXAMPLES))(
    "no event holds a login, name or path: $action",
    (event, expected) => {
      const { record, lines, entries } = capture();
      const [login, name, path] = PRIVATE;
      const detail = Object.keys(event).filter((field) => field !== "action");
      const replaced = Object.fromEntries(detail.map((field) => [field, name]));

      record(untyped({ ...event, login, name, path, actor: login, ip: "203.0.113.7" }));
      record(untyped({ ...event, ...replaced }));

      const output = lines.join("");
      for (const value of [...PRIVATE, "203.0.113.7"]) expect(output).not.toContain(value);
      expect(entries()[0]).toMatchObject(expected);
      expect(entries()[1]).toMatchObject({
        action: event.action,
        actor: expected.actor,
        ...Object.fromEntries(detail.map((field) => [field, "unknown"])),
      });
    },
  );

  test("the types refuse free text and additional fields", () => {
    const { record } = capture();
    const text = String("marker-login");

    // @ts-expect-error a reason is one of a fixed list
    record({ action: "sign_in_refusal", requestId: REQUEST_ID, reason: text });
    record({
      action: "sign_in_refusal",
      requestId: REQUEST_ID,
      reason: "other_account",
      // @ts-expect-error the refused account is not recorded
      login: text,
    });
    // @ts-expect-error a purge names the app
    record({ action: "purge", requestId: REQUEST_ID, result: "success" });
    // @ts-expect-error no other type
    record({ action: "search", requestId: REQUEST_ID });
  });

  test("are written at the strictest log level", () => {
    const { record, lines } = capture("fatal");

    record(EXAMPLES.sign_in_refusal[0]);

    expect(lines).toHaveLength(1);
  });
});

describe("recording never disturbs the request", () => {
  test("a value that is no event is reported without its content", () => {
    const { record, lines, entries } = capture();
    const hostile = {
      get action(): string {
        throw new Error("marker-login");
      },
    };

    for (const value of [undefined, null, "marker-login", hostile]) record(untyped(value));

    expect(entries()).toHaveLength(4);
    for (const entry of entries()) {
      expect(entry).toMatchObject({ level: "error", msg: "a security event was not recorded" });
    }
    expect(lines.join("")).not.toContain("marker-login");
  });

  test("a failed write is reported", () => {
    const error = vi.fn();
    const failure = new Error("disk full");
    const audit = () => {
      throw failure;
    };

    createSecurityEventRecorder({ audit, error })(EXAMPLES.purge[0]);

    expect(error).toHaveBeenCalledExactlyOnceWith("a security event was not recorded", {}, failure);
  });

  test("a logger that cannot write at all does not throw", () => {
    const fail = () => {
      throw new Error("closed");
    };
    const record = createSecurityEventRecorder({ audit: fail, error: fail });

    expect(() => record(EXAMPLES.delete_all[0])).not.toThrow();
  });
});
