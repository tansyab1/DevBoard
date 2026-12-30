import { describe, expect, it } from "vitest";
import { z } from "zod";
import {
  assertExplicitObjects,
  integerText,
  validate,
  validateBody,
  validateQuery,
} from "./validate";

const strict = z.strictObject({
  scope: z.enum(["all", "app"]),
  "a/b~c": z.string().optional(),
  counts: z.array(z.strictObject({ value: z.int().max(10) })).optional(),
});

/** The fields that the action refuses. */
function errorsOf(action: () => unknown): unknown {
  try {
    action();
  } catch (error) {
    expect(error).toMatchObject({ code: "validation_failed" });
    return (error as { errors: unknown }).errors;
  }
  throw new Error("nothing was refused");
}

describe("validateBody", () => {
  it("returns the checked value", () => {
    expect(validateBody(strict, { scope: "all" })).toEqual({ scope: "all" });
  });

  it.each<[string, unknown, unknown[]]>([
    ["a wrong value", { scope: "x" }, [{ field: "/scope", code: "invalid_value" }]],
    ["a missing field", {}, [{ field: "/scope", code: "invalid_value" }]],
    [
      "each unknown field",
      { scope: "all", isAdmin: true, "x/y": 1 },
      [
        { field: "/isAdmin", code: "unknown_field" },
        { field: "/x~1y", code: "unknown_field" },
      ],
    ],
    [
      "a nested field",
      { scope: "all", counts: [{ value: 1 }, { value: 11, extra: 1 }] },
      [
        { field: "/counts/1/value", code: "too_big" },
        { field: "/counts/1/extra", code: "unknown_field" },
      ],
    ],
    [
      "a name with special characters",
      { scope: "all", "a/b~c": 1 },
      [{ field: "/a~1b~0c", code: "invalid_type" }],
    ],
    ["a body that is no object", null, [{ field: "", code: "invalid_type" }]],
  ])("refuses %s", (_, body, errors) => {
    expect(errorsOf(() => validateBody(strict, body))).toEqual(errors);
  });

  it("refuses __proto__ or leaves it out, and never applies it", () => {
    const body: unknown = JSON.parse('{"scope":"all","__proto__":{"isAdmin":true}}');
    let result: object = {};
    try {
      result = validateBody(strict, body);
    } catch (error) {
      expect(error).toMatchObject({ code: "validation_failed" });
    }
    expect("isAdmin" in result).toBe(false);
  });

  it.each(["1e400", "-1e400", "9007199254740993", "1.5", "1e308"])(
    "refuses the number %s for an integer",
    (number) => {
      const body: unknown = JSON.parse(`{"value":${number}}`);

      expect(errorsOf(() => validateBody(z.strictObject({ value: z.int() }), body))).toMatchObject([
        { field: "/value" },
      ]);
    },
  );

  it("names at most 20 fields", () => {
    const body = Object.fromEntries(Array.from({ length: 50 }, (_, index) => [`f${index}`, 1]));

    expect(errorsOf(() => validateBody(strict, body))).toHaveLength(20);
  });

  it("cuts a long name of an unknown field", () => {
    const [error] = errorsOf(() =>
      validateBody(strict, { scope: "all", ["😀".repeat(30_000)]: 1 }),
    ) as [{ field: string }];

    expect(error.field).toBe(`/${"😀".repeat(99)}…`);
  });

  it("counts characters, so 60 emoji are not cut", () => {
    const name = "😀".repeat(60);

    expect(errorsOf(() => validateBody(strict, { scope: "all", [name]: 1 }))).toEqual([
      { field: `/${name}`, code: "unknown_field" },
    ]);
  });

  it("does not repeat a refused value", () => {
    const errors = errorsOf(() => validateBody(strict, { scope: "marker-value" }));

    expect(JSON.stringify(errors)).not.toContain("marker-value");
  });
});

describe("validateQuery", () => {
  const query = z.strictObject({ limit: integerText({ min: 1, max: 100 }).default(50) });
  const read = (text: string) => validateQuery(query, new URLSearchParams(text));

  it("returns the values or their defaults", () => {
    expect(read("limit=7")).toEqual({ limit: 7 });
    expect(read("")).toEqual({ limit: 50 });
  });

  it.each([
    ["limit=1&limit=1", [{ field: "limit", code: "repeated" }]],
    ["limit=1&limit=2&limit=3", [{ field: "limit", code: "repeated" }]],
    ["limit=0", [{ field: "limit", code: "too_small" }]],
    ["limit=101", [{ field: "limit", code: "too_big" }]],
    ["Limit=1", [{ field: "Limit", code: "unknown_field" }]],
    ["__proto__=1&__proto__=2", [{ field: "__proto__", code: "repeated" }]],
  ])("refuses %s", (text, errors) => {
    expect(errorsOf(() => read(text))).toEqual(errors);
  });

  it("cuts the name of a repeated parameter", () => {
    const name = "x".repeat(5_000);

    expect(errorsOf(() => read(`${name}=1&${name}=2`))).toEqual([
      { field: `${"x".repeat(100)}…`, code: "repeated" },
    ]);
  });

  it.each(["", "abc", "1.0", "1e1", "0x10", "+5", "-5", "%205", "9".repeat(400), "٣"])(
    "refuses the limit '%s'",
    (text) => {
      expect(errorsOf(() => read(`limit=${text}`))).toMatchObject([{ field: "limit" }]);
    },
  );
});

describe("validate", () => {
  it("names a parameter without a slash", () => {
    const schema = z.strictObject({ appId: z.string().max(3) });

    expect(errorsOf(() => validate(schema, { appId: "marker" }))).toEqual([
      { field: "appId", code: "too_big" },
    ]);
  });
});

describe("assertExplicitObjects", () => {
  const silent = z.object({ a: z.string() });

  it.each<[string, z.ZodType]>([
    ["an object", silent],
    ["a field", z.strictObject({ b: silent })],
    ["a list", z.array(silent)],
    ["a union", z.union([z.strictObject({}), silent])],
    ["an optional value", z.strictObject({ b: silent.optional() })],
    [
      "a pipe",
      z
        .string()
        .transform(() => ({ a: "" }))
        .pipe(silent),
    ],
    ["a lazy schema", z.lazy(() => silent)],
  ])("fails for z.object() in %s, which would drop unknown fields in silence", (_, schema) => {
    expect(() => assertExplicitObjects(schema)).toThrow(/z\.strictObject/);
  });

  it("accepts strict and loose objects, also when they contain themselves", () => {
    const tree: z.ZodType = z.strictObject({ children: z.array(z.lazy(() => tree)) });

    expect(() => assertExplicitObjects(z.union([tree, z.looseObject({})]))).not.toThrow();
  });
});
