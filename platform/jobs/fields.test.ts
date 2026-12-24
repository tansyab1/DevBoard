import { z } from "zod";
import { describe, expect, test } from "vitest";
import { code, count, defineJob, internalId } from ".";

const ID = "7b0f1c2e-8f5a-4c1b-9d3e-2a6f4b8c0d1e";
const settings = { queue: "app-enrich", policy: "stately" } as const;
const page = defineJob({
  ...settings,
  payload: { appId: internalId(), page: count({ max: 50 }), reason: code(["import", "retry"]) },
  key: "appId",
});
const sent = { appId: ID, page: 3, reason: "import" } as const;

describe("the fields of a payload", () => {
  test("only IDs, bounded numbers and fixed codes are accepted", () => {
    expect(page.parse(sent)).toEqual(sent);
    expect(page.keyOf(sent)).toBe(ID);
  });

  test.each([
    ["a name instead of the ID", { ...sent, appId: "marker" }],
    ["a number instead of the ID", { ...sent, appId: 12 }],
    ["a text field", { ...sent, name: "marker" }],
    ["a text instead of the number", { ...sent, page: "marker" }],
    ["a number above the limit", { ...sent, page: 51 }],
    ["a negative number", { ...sent, page: -1 }],
    ["a broken number", { ...sent, page: 1.5 }],
    ["an unknown code", { ...sent, reason: "marker" }],
    ["a missing field", { appId: ID }],
    ["a list", [sent]],
    ["no payload", null],
  ])("%s is refused, and the error does not repeat it", (_name, given) => {
    const refusal = catchError(() => page.parse(given));
    expect(refusal).toMatchObject({ name: "JobPayloadError" });
    expect(`${String(refusal)}${JSON.stringify(refusal)}`).not.toContain("marker");
  });

  test("a job without fields has no payload", () => {
    const tick = defineJob({ queue: "schedule-tick", policy: "exclusive", payload: {} });
    expect(tick.parse(null)).toBeNull();
    expect(tick.keyOf(null)).toBeUndefined();
    expect(() => tick.parse({})).toThrow("schedule-tick");
  });

  test("a payload with a text field does not compile and is refused when it is defined", () => {
    // @ts-expect-error A free schema could accept a name.
    expect(() => defineJob({ ...settings, payload: { name: z.string() } })).toThrow(TypeError);
    // @ts-expect-error A list of codes that is not fixed in the source.
    const free = () => code(["a"] as string[]);
    expect(free).not.toThrow();
    // @ts-expect-error A code that the job does not name.
    expect(page.keyOf({ ...sent, reason: "a name" })).toBe(ID);
  });

  test.each([
    "githubRepoId",
    "github_id",
    "deliveryId",
    "installationId",
    "repositoryId",
    "senderLogin",
  ])("the field %s is refused, because the tables of pg-boss keep samples of payloads", (name) => {
    expect(() => defineJob({ ...settings, payload: { [name]: internalId() } })).toThrow(name);
  });

  test("codes and limits are checked when they are defined", () => {
    expect(() => code(["A name with spaces"])).toThrow(TypeError);
    expect(() => code([])).toThrow(TypeError);
    // GitHub numbers its repositories above 100,000, so no count can hold one of today.
    expect(() => count({ max: 100_001 })).toThrow(RangeError);
    expect(() => count({ max: 0 })).toThrow(RangeError);
  });

  test("the key must be an ID of the payload", () => {
    const payload = { page: count({ max: 5 }) };
    // @ts-expect-error A count would let jobs of different apps block each other.
    expect(() => defineJob({ ...settings, payload, key: "page" })).toThrow(TypeError);
  });

  test("the deadline must come before the expiry", () => {
    const wrong = { ...settings, payload: {}, expireInSeconds: 300, deadlineSeconds: 300 };
    expect(() => defineJob(wrong)).toThrow(RangeError);
  });
});

function catchError(action: () => unknown): unknown {
  try {
    action();
  } catch (error) {
    return error;
  }
  throw new Error("Nothing was thrown.");
}
