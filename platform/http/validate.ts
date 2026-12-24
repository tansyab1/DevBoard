import "server-only";
import { z } from "zod";
import { ProblemError, type FieldProblem } from "./problem";

const MAX_LISTED_ERRORS = 20;
/** The client chooses the names of unknown fields, so they are not repeated in full. */
const MAX_NAME_LENGTH = 100;

type Path = readonly PropertyKey[];

/** Checks path parameters or headers. The errors name a parameter. */
export const validate = <S extends z.ZodType>(schema: S, value: unknown): z.output<S> =>
  check(schema, value, (path) => path.map(String).join("."));

/** Checks a JSON body. The errors name a field as a JSON pointer. */
export const validateBody = <S extends z.ZodType>(schema: S, body: unknown): z.output<S> =>
  check(schema, body, (path) => path.map((key) => `/${escapePointer(String(key))}`).join(""));

/** Checks a query. A repeated parameter is refused, because its readers could choose different values. */
export function validateQuery<S extends z.ZodType>(schema: S, query: URLSearchParams): z.output<S> {
  const seen = new Set<string>();
  const repeated = new Set<string>();
  for (const name of query.keys()) (seen.has(name) ? repeated : seen).add(name);
  if (repeated.size > 0) refuse([...repeated].map((field) => ({ field, code: "repeated" })));
  return validate(schema, Object.fromEntries(query));
}

/** A whole number in a query or path, written with digits only. */
export const integerText = ({ min, max }: { readonly min: number; readonly max: number }) =>
  z
    .string()
    .regex(/^\d{1,15}$/)
    .transform(Number)
    .pipe(z.int().min(min).max(max));

/**
 * Fails for `z.object()`, which drops unknown fields in silence. `z.strictObject()` refuses them, and
 * `z.looseObject()` says openly that they are allowed.
 */
export function assertExplicitObjects(schema: z.ZodType, seen = new Set<unknown>()): void {
  if (seen.has(schema)) return;
  seen.add(schema);
  if (schema instanceof z.ZodObject && !schema.def.catchall) {
    throw new TypeError("Use z.strictObject() or z.looseObject() for input, not z.object().");
  }
  childrenOf(schema).forEach((child) => assertExplicitObjects(child, seen));
}

/** The schemas inside a schema: the element of a list, the fields of an object and so on. */
function childrenOf(schema: z.ZodType): z.ZodType[] {
  if (schema instanceof z.ZodLazy) return [schema.unwrap() as z.ZodType];
  const isGroup = (part: unknown) =>
    typeof part === "object" && part !== null && !(part instanceof z.ZodType);
  return Object.values(schema.def)
    .flatMap((part: unknown): unknown[] => (isGroup(part) ? Object.values(part as object) : [part]))
    .filter((part) => part instanceof z.ZodType);
}

function check<S extends z.ZodType>(
  schema: S,
  value: unknown,
  nameOf: (path: Path) => string,
): z.output<S> {
  const result = schema.safeParse(value);
  if (result.success) return result.data;
  return refuse(
    result.error.issues.flatMap((issue) =>
      issue.code === "unrecognized_keys"
        ? issue.keys.map((key) => ({
            field: nameOf([...issue.path, key]),
            code: "unknown_field",
          }))
        : [{ field: nameOf(issue.path), code: issue.code }],
    ),
  );
}

function refuse(errors: readonly FieldProblem[]): never {
  throw new ProblemError("validation_failed", {
    errors: errors
      .slice(0, MAX_LISTED_ERRORS)
      .map(({ field, code }) => ({ field: shortened(field), code })),
  });
}

/** Cuts between characters and not inside one. */
function shortened(name: string): string {
  if (name.length <= MAX_NAME_LENGTH) return name;
  const characters = Array.from(name.slice(0, 2 * MAX_NAME_LENGTH + 1));
  return characters.length <= MAX_NAME_LENGTH
    ? name
    : `${characters.slice(0, MAX_NAME_LENGTH).join("")}…`;
}

/** RFC 6901 §3. */
const escapePointer = (key: string) => key.replaceAll("~", "~0").replaceAll("/", "~1");
