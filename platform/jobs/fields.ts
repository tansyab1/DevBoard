import { z } from "zod";

/**
 * The only types that a payload field can have. There is none for text, so a name or content cannot reach
 * the tables of pg-boss, whose planner samples outlive a deleted row (ADR-0004, ADR-0007).
 */

type FieldKind = "id" | "count" | "code";

/** Made only by the functions below. The private member keeps every other schema out, also for the types. */
class PayloadField<T extends string | number, K extends FieldKind> {
  readonly #schema: z.ZodType<T>;

  constructor(
    schema: z.ZodType<T>,
    readonly kind: K,
  ) {
    this.#schema = schema;
  }

  get schema(): z.ZodType<T> {
    return this.#schema;
  }
}

export type Field<
  T extends string | number = string | number,
  K extends FieldKind = FieldKind,
> = PayloadField<T, K>;
export type Fields = Readonly<Record<string, Field>>;

/** What a sender passes and a handler gets. A job without fields has the payload `null`. */
export type Payload<F extends Fields> = keyof F extends never
  ? null
  : { readonly [N in keyof F]: F[N] extends Field<infer T> ? T : never };

/** GitHub's IDs of repositories and installations are larger, so no count can carry one of today. */
const HIGHEST_COUNT = 100_000;
const CODE = /^[a-z][a-z\d_-]{0,39}$/;
/** A field with such a name would hold an ID or a name from GitHub. Our own IDs are random. */
const FROM_GITHUB = /github|deliver|installation|repo|login|name|url|sha/i;

/** The random ID of one of our own rows. */
export const internalId = (): Field<string, "id"> => new PayloadField(z.uuid(), "id");

/** A whole number from 0 to `max`, for example a page. */
export function count({ max }: { readonly max: number }): Field<number, "count"> {
  if (!Number.isInteger(max) || max < 1 || max > HIGHEST_COUNT) {
    throw new RangeError(`A count needs a limit from 1 to ${String(HIGHEST_COUNT)}.`);
  }
  return new PayloadField(z.int().min(0).max(max), "count");
}

/** One of these codes, which must stand in the source: a list of the type `string[]` does not compile. */
export function code<const C extends readonly string[]>(
  codes: C & (string extends C[number] ? never : unknown),
): Field<C[number], "code"> {
  if (codes.length === 0 || !codes.every((item) => CODE.test(item))) {
    throw new TypeError("A code has only lower-case letters, digits, _ and -.");
  }
  return new PayloadField<C[number], "code">(z.enum(codes), "code");
}

/** The strict schema of a payload. Fails when the job is defined, so before any job exists. */
export function payloadSchema<F extends Fields>(fields: F): z.ZodType<Payload<F>> {
  const entries = Object.entries(fields);
  for (const [name, field] of entries) {
    if (!(field instanceof PayloadField)) {
      throw new TypeError(`The field ${name} must be an internalId(), a count() or a code().`);
    }
    if (FROM_GITHUB.test(name)) {
      throw new TypeError(`The field ${name} seems to hold a value from GitHub.`);
    }
  }
  const schema =
    entries.length === 0
      ? z.null()
      : z.strictObject(Object.fromEntries(entries.map(([name, field]) => [name, field.schema])));
  return schema as unknown as z.ZodType<Payload<F>>;
}
