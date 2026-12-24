/**
 * Failures by a plan: random but repeatable, per repository, per kind of request and per window of
 * time. `FaultPlan` in `limits.ts` is for a test that counts requests; this is for outages and for
 * simulations. It says what GitHub does, and knows no rule of DevBoard's sync.
 *
 * `failureAt()` is a pure function, so a simulation with its own clock can call it without a server.
 * The same seed gives the same failures in every run: each draw is a hash of the seed, the kind,
 * the repositories and the number of the request, so parallel requests to others change nothing.
 *
 * GitHub documents a timeout as `502` or `504`; the other effects are plain network errors:
 * https://docs.github.com/en/graphql/overview/rate-limits-and-query-limits-for-the-graphql-api#timeouts
 */
import { createHash } from "node:crypto";
import { z } from "zod";

import { faultSchema, type FaultEffect, type Now } from "./limits";

// --- Control commands ----------------------------------------------------------------------------

export const nothing = z.strictObject({});
export const byId = z.strictObject({ id: z.int() });

/** A command checks its argument, in the process and over HTTP alike. */
export const command =
  <S extends z.ZodType, R>(schema: S, run: (input: z.output<S>) => R) =>
  (input: z.input<S>): R =>
    run(schema.parse(input));
export const simple = <R>(run: () => R) => {
  const checked = command(nothing, run);
  return (input: z.input<typeof nothing> = {}): R => checked(input);
};

// --- Randomness ----------------------------------------------------------------------------------

const RANDOM_BYTES = 6;

/** A number from 0 up to 1 that depends only on the parts. */
export const randomOf = (...parts: readonly (string | number)[]): number =>
  createHash("sha256").update(JSON.stringify(parts)).digest().readUIntBE(0, RANDOM_BYTES) /
  2 ** (8 * RANDOM_BYTES);

/** One item, chosen by the parts. */
export const pick = <T>(items: readonly T[], ...parts: readonly (string | number)[]): T => {
  const item = items[Math.floor(randomOf(...parts) * items.length)];
  if (item === undefined) throw new Error("Nothing to choose from");
  return item;
};

// --- Rules ---------------------------------------------------------------------------------------

export const SERVICES = ["api", "web", "npm", "pypi"] as const;
export type Service = (typeof SERVICES)[number];

const oneOrMore = <T extends z.ZodType>(item: T) => z.union([item, z.array(item).min(1)]);
const positiveMs = z.int().positive();
const startMs = z.int().nonnegative();

const effectSchema = z.union([
  faultSchema.shape.effect,
  /** The right answer after a time that is drawn between the two. */
  z
    .strictObject({ type: z.literal("slow"), minMs: startMs, maxMs: startMs })
    .refine(({ minMs, maxMs }) => minMs <= maxMs, "minMs is above maxMs"),
]);

export const failuresSchema = z.strictObject({
  seed: z.union([z.string(), z.number()]).default(1),
  /** Requests with all the named properties. Without any, all requests of all services. */
  match: z
    .strictObject({
      service: oneOrMore(z.enum(SERVICES)).optional(),
      method: z.string().optional(),
      kind: oneOrMore(z.string()).optional(),
      /** The name of a GraphQL operation. */
      operation: oneOrMore(z.string()).optional(),
      /** An ID, or `owner/name`. A GraphQL request matches if it names one of them. */
      repository: oneOrMore(z.union([z.int(), z.string()])).optional(),
    })
    .default({}),
  /** What happens. One of several is drawn for each request. */
  effects: z.union([effectSchema, z.array(effectSchema).min(1)]),
  /** How many of the matching requests fail. */
  probability: z.number().min(0).max(1).default(1),
  /** Only this many repositories, or this share of all, rounded down. The seed chooses them. */
  group: z
    .strictObject({
      size: z.int().nonnegative().optional(),
      share: z.number().min(0).max(1).optional(),
      /** Another choice in each cycle. */
      changes: z.boolean().default(false),
    })
    .refine(({ size, share }) => (size === undefined) !== (share === undefined), {
      message: "Give either size or share",
    })
    .optional(),
  /** Milliseconds since the rule was added, on the clock of the fake. */
  startAfterMs: startMs.default(0),
  endAfterMs: positiveMs.optional(),
  /** Fails, works, and fails again. Without `times` it goes on. */
  cycle: z
    .strictObject({ failMs: positiveMs, workMs: positiveMs, times: z.int().positive().optional() })
    .optional(),
});
export type FailureRule = z.infer<typeof failuresSchema>;

export interface FailureRequest {
  readonly service: Service;
  readonly method: string;
  readonly kind: string | null;
  readonly operation: string | undefined;
  /** One for most requests, several for a GraphQL batch, none for a token or a list. */
  readonly repositories: readonly { readonly id: number; readonly fullName: string }[];
}
export interface Moment {
  /** Milliseconds since the rule began. */
  readonly at: number;
  /** The number of this request among those of its kind and repositories. */
  readonly sequence: number;
  /** All repositories, from which a group is chosen. */
  readonly repositoryIds: readonly number[];
}

const isOneOf = <T>(expected: T | readonly T[] | undefined, isIt: (item: T) => boolean): boolean =>
  expected === undefined || [expected].flat().some((item) => isIt(item as T));

const isMatch = ({ match }: FailureRule, request: FailureRequest): boolean =>
  isOneOf(match.service, (service) => service === request.service) &&
  isOneOf(match.method, (method) => method.toUpperCase() === request.method) &&
  isOneOf(match.kind, (kind) => kind === request.kind) &&
  isOneOf(match.operation, (operation) => operation === request.operation) &&
  isOneOf(match.repository, (expected) =>
    request.repositories.some(({ id, fullName }) =>
      typeof expected === "number"
        ? expected === id
        : expected.toLowerCase() === fullName.toLowerCase(),
    ),
  );

/** The cycle that fails at this time, or nothing while everything works. */
function failingCycle(rule: FailureRule, at: number): number | undefined {
  const since = at - rule.startAfterMs;
  if (since < 0 || (rule.endAfterMs !== undefined && at >= rule.endAfterMs)) return undefined;
  if (!rule.cycle) return 0;
  const { failMs, workMs, times = Infinity } = rule.cycle;
  const cycle = Math.floor(since / (failMs + workMs));
  return cycle < times && since % (failMs + workMs) < failMs ? cycle : undefined;
}

function chooseGroup(rule: FailureRule, cycle: number, ids: readonly number[]): readonly number[] {
  if (!rule.group) return ids;
  const { size, share = 0, changes } = rule.group;
  const round = changes ? cycle : 0;
  const count = size ?? Math.floor(share * ids.length);
  return ids
    .map((id) => ({ id, rank: randomOf(rule.seed, "group", round, id) }))
    .toSorted((first, second) => first.rank - second.rank)
    .slice(0, count)
    .map(({ id }) => id);
}

/** The repositories that fail at a time. Without a group, all; while everything works, none. */
export function failingGroup(
  rule: FailureRule,
  at: number,
  repositoryIds: readonly number[],
): readonly number[] {
  const cycle = failingCycle(rule, at);
  return cycle === undefined ? [] : chooseGroup(rule, cycle, repositoryIds);
}

/** The requests that share one sequence of draws. */
const drawKey = ({ service, method, kind, operation, repositories }: FailureRequest): string =>
  JSON.stringify([service, method, kind, operation, repositories.map(({ id }) => id)]);

/** What a rule does to a request, or nothing. */
export function failureAt(
  rule: FailureRule,
  request: FailureRequest,
  { at, sequence, repositoryIds }: Moment,
): FaultEffect | undefined {
  const cycle = failingCycle(rule, at);
  if (cycle === undefined || !isMatch(rule, request)) return undefined;
  if (rule.group) {
    const group = new Set(chooseGroup(rule, cycle, repositoryIds));
    if (!request.repositories.some(({ id }) => group.has(id))) return undefined;
  }
  const draw = (purpose: string) => randomOf(rule.seed, purpose, drawKey(request), sequence);
  if (draw("fails") >= rule.probability) return undefined;

  const effects = [rule.effects].flat();
  const effect = pick(effects, rule.seed, "effect", drawKey(request), sequence);
  if (effect.type !== "slow") return effect;
  const { minMs, maxMs } = effect;
  return { type: "delay", ms: Math.round(minMs + draw("delay") * (maxMs - minMs)) };
}

interface ActiveRule {
  readonly id: number;
  readonly rule: FailureRule;
  readonly startedAt: number;
}

/** The rules of a running fake. */
export class Failures {
  readonly #now: Now;
  #rules: readonly ActiveRule[] = [];
  #lastId = 0;
  #sequences: ReadonlyMap<string, number> = new Map();

  constructor(now: Now) {
    this.#now = now;
  }

  add(rule: FailureRule): { id: number } {
    const id = ++this.#lastId;
    this.#rules = [...this.#rules, { id, rule, startedAt: this.#now() }];
    return { id };
  }

  remove(id: number): void {
    this.#rules = this.#rules.filter((active) => active.id !== id);
  }

  /** Ends all rules, and starts the draws again. */
  clear(): void {
    this.#rules = [];
    this.#sequences = new Map();
    this.#lastId = 0;
  }

  /** The effect of the first rule that hits this request. */
  next(request: FailureRequest, repositoryIds: readonly number[]): FaultEffect | undefined {
    if (this.#rules.length === 0) return undefined;
    const key = drawKey(request);
    const sequence = this.#sequences.get(key) ?? 0;
    this.#sequences = new Map(this.#sequences).set(key, sequence + 1);
    for (const { rule, startedAt } of this.#rules) {
      const moment = { at: this.#now() - startedAt, sequence, repositoryIds };
      const effect = failureAt(rule, request, moment);
      if (effect) return effect;
    }
    return undefined;
  }
}

export const failureControl = (failures: () => Failures) => ({
  addFailures: command(failuresSchema, (rule) => failures().add(rule)),
  removeFailures: command(byId, ({ id }) => failures().remove(id)),
  clearFailures: simple(() => failures().clear()),
});
