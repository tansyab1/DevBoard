/**
 * The part of GitHub's GraphQL API that DevBoard's sync reads. It parses and checks each query, so a
 * query with a field or an argument that is not in `graphql-schema.ts` is refused.
 *
 * Sources, read on 2026-12-24:
 * - https://docs.github.com/en/graphql/overview/rate-limits-and-query-limits-for-the-graphql-api
 *   (cost, node limit, `first` and `last`, and that a used-up limit answers 200 with an error)
 * - https://docs.github.com/public/fpt/schema.docs.graphql (types, fields, arguments, enums)
 *
 * Not documented, so T-136 compares it: the codes and texts of errors, `isTruncated`, the login of a
 * Bot without `[bot]`, and whether a connection that only reads `totalCount` needs `first` (here it
 * does, as the page says).
 *
 * Simplified: only the first error of a wrong query is reported; unused variables and fragments, the
 * type of a variable at its place, and two different fields under one name are not checked; no
 * introspection, no mutations; a field that fails is `null` even if the schema says it never is; the
 * limit of 900 points a minute of REST also holds here, although GitHub allows 2,000.
 */
import { z } from "zod";

import type { Repository, World } from "./app";
import { callerKey, type Caller } from "./auth";
import {
  errorBody,
  Parser,
  QueryError,
  type Arguments,
  type Document,
  type FieldSelection,
  type Fragment,
  type Operation,
  type Selection,
} from "./graphql-language";
import {
  ABSTRACT,
  coerce,
  readVariables,
  TYPES,
  type Args,
  type Context,
  type Field,
  type Typed,
  type Variables,
} from "./graphql-schema";
import { problem, type Answer, type RateLimits } from "./limits";
import { nodeId, type Contents } from "./contents";
import type { Call, Route } from "./server";

const LARGEST_PAGE = 100;
const MOST_NODES = 500_000;
const REQUESTS_PER_POINT = 100;
const SECOND = 1_000;

// --- Check ---------------------------------------------------------------------------------------

function fieldOf(type: string, name: string): Field | undefined {
  const abstract = ABSTRACT[type];
  if (!abstract) return TYPES[type]?.[name];
  return abstract.fields.includes(name) ? TYPES[abstract.types[0] ?? ""]?.[name] : undefined;
}
const isObject = (type: string): boolean => type in TYPES || type in ABSTRACT;

/** Checks a query, and counts what GitHub's page says to count. */
class Checker {
  readonly #fragments: ReadonlyMap<string, Fragment>;
  readonly #variables: Variables;
  /** "Add up the number of requests needed to fulfill each unique connection in the call." */
  requests = 0;
  nodes = 0;

  constructor(fragments: ReadonlyMap<string, Fragment>, variables: Variables) {
    this.#fragments = fragments;
    this.#variables = variables;
  }

  /** `parents` is the number of objects that these selections are read for. */
  check(
    selections: readonly Selection[],
    type: string,
    parents: number,
    open: readonly string[] = [],
  ): void {
    for (const selection of selections) {
      this.#checkDirectives(selection);
      if (selection.kind === "field") {
        this.#checkField(selection, type, parents, open);
      } else if (selection.kind === "inline") {
        const on = this.#knownType(selection.on ?? type, selection);
        this.check(selection.selections, on, parents, open);
      } else {
        const fragment = this.#fragments.get(selection.name);
        if (!fragment || open.includes(selection.name)) {
          throw new QueryError(
            `Fragment ${selection.name} was used, but not defined, or in itself`,
            {
              code: "useAndDefineFragment",
              at: selection.at,
            },
          );
        }
        const on = this.#knownType(fragment.on, selection);
        this.check(fragment.selections, on, parents, [...open, selection.name]);
      }
    }
  }

  #knownType(type: string, { at }: Selection): string {
    if (isObject(type)) return type;
    throw new QueryError(`No such type ${type}, so it can't be a fragment condition`, {
      code: "undefinedType",
      at,
    });
  }

  #checkDirectives({ directives, at }: Selection): void {
    for (const { name, args } of directives) {
      if (name !== "include" && name !== "skip") {
        throw new QueryError(`Directive @${name} is not defined`, {
          code: "undefinedDirective",
          at,
        });
      }
      this.#arguments({ if: "Boolean!" }, args, `Directive '${name}'`, at);
    }
  }

  #checkField(selection: FieldSelection, type: string, parents: number, open: readonly string[]) {
    const { name, args, selections, at } = selection;
    if (name === "__typename") return;
    const known = fieldOf(type, name);
    if (!known) {
      const message = `Field '${name}' doesn't exist on type '${type}', or the fake GitHub lacks it`;
      throw new QueryError(message, { code: "undefinedField", at });
    }
    const values = this.#arguments(known.args, args, `Field '${name}'`, at);
    if (isObject(known.type) !== (selections !== undefined)) {
      throw new QueryError(
        selections
          ? `Selections can't be made on ${known.type} (field '${name}' has selections)`
          : `Field must have selections (field '${name}' returns ${known.type})`,
        { code: "selectionMismatch", at },
      );
    }
    let size = 1;
    if (known.isConnection) {
      size = this.#pageSize(values, name, selection);
      this.requests += parents;
      this.nodes += parents * size;
    }
    if (selections) this.check(selections, known.type, parents * size, open);
  }

  #arguments(
    types: Readonly<Record<string, string>>,
    args: Arguments,
    where: string,
    at: Selection["at"],
  ): Args {
    const unknown = Object.keys(args).find((name) => !(name in types));
    if (unknown !== undefined) {
      const message = `${where} doesn't accept argument '${unknown}', or the fake GitHub lacks it`;
      throw new QueryError(message, { code: "argumentNotAccepted", at });
    }
    const values = Object.entries(types).map(([name, type]) => {
      const value = args[name];
      if (value === undefined && type.endsWith("!")) {
        const message = `${where} is missing required arguments: ${name}`;
        throw new QueryError(message, { code: "missingRequiredArguments", at });
      }
      if (value?.kind === "variable" && !this.#variables.has(value.name)) {
        const message = `Variable $${value.name} is used but not declared`;
        throw new QueryError(message, { code: "variableNotDefined", at });
      }
      try {
        return [name, coerce(type, value, this.#variables)] as const;
      } catch (error) {
        const reason = error instanceof Error ? error.message : "";
        const message = `Argument '${name}' on ${where} has an invalid value. ${reason}`;
        throw new QueryError(message, { code: "argumentLiteralsIncompatible", at });
      }
    });
    return Object.fromEntries(values);
  }

  #pageSize({ first, last }: Args, name: string, { at }: Selection): number {
    const sizes = [first, last].filter((size) => typeof size === "number");
    if (sizes.length === 0) {
      throw new QueryError(
        `You must provide a \`first\` or \`last\` value to properly paginate the \`${name}\` connection.`,
        { type: "MISSING_PAGINATION_BOUNDARIES", at },
      );
    }
    if (sizes.some((size) => size < 1 || size > LARGEST_PAGE)) {
      throw new QueryError(
        `Requesting records on the \`${name}\` connection needs \`first\` and \`last\` from 1 to ${LARGEST_PAGE}.`,
        { type: "EXCESSIVE_PAGINATION", at },
      );
    }
    return Math.min(...sizes);
  }
}

// --- Run -----------------------------------------------------------------------------------------

type ErrorBody = ReturnType<typeof errorBody>;
type Path = readonly (string | number)[];

class Runner {
  readonly #context: Context;
  readonly errors: ErrorBody[] = [];

  constructor(context: Context) {
    this.#context = context;
  }

  #valueOf = (args: Arguments, types: Readonly<Record<string, string>>): Args =>
    Object.fromEntries(
      Object.entries(types).map(([name, type]) => [
        name,
        coerce(type, args[name], this.#context.variables),
      ]),
    );

  #isIncluded = ({ directives }: Selection): boolean =>
    directives.every(
      ({ name, args }) => this.#valueOf(args, { if: "Boolean!" }).if === (name === "include"),
    );

  /** The fields for one object. The same name twice is one field with both selections. */
  #collect(selections: readonly Selection[], typename: string): Map<string, FieldSelection> {
    const fields = new Map<string, FieldSelection>();
    const add = (item: FieldSelection) => {
      const known = fields.get(item.key);
      const both = [...(known?.selections ?? []), ...(item.selections ?? [])];
      fields.set(item.key, { ...item, selections: item.selections && both });
    };
    for (const selection of selections.filter(this.#isIncluded)) {
      if (selection.kind === "field") {
        add(selection);
        continue;
      }
      const part =
        selection.kind === "inline" ? selection : this.#context.fragments.get(selection.name);
      const on = part?.on ?? typename;
      if (part && (on === typename || ABSTRACT[on]?.types.includes(typename))) {
        this.#collect(part.selections, typename).forEach(add);
      }
    }
    return fields;
  }

  object(selections: readonly Selection[], typename: string, source: unknown, path: Path) {
    const entries = [...this.#collect(selections, typename)].map(([key, selection]) => [
      key,
      selection.name === "__typename"
        ? typename
        : this.#field(selection, typename, source, [...path, key]),
    ]);
    return Object.fromEntries(entries) as Record<string, unknown>;
  }

  #field(selection: FieldSelection, typename: string, source: unknown, path: Path): unknown {
    const known = fieldOf(typename, selection.name);
    if (!known) return null;
    try {
      this.#checkPermission(known, source);
      const args = this.#valueOf(selection.args, known.args);
      const value = known.resolve(source as never, args, this.#context);
      return this.#complete(selection, known.type, value, path);
    } catch (error) {
      if (!(error instanceof QueryError)) throw error;
      const { message, details } = error;
      const located = new QueryError(message, { ...details, at: selection.at });
      this.errors.push(errorBody(located, path));
      return null;
    }
  }

  #checkPermission({ permissions }: Field, source: unknown): void {
    const { caller } = this.#context;
    if (permissions.length === 0 || caller.type !== "installation") return;
    const { repository } = source as { repository: Repository };
    if (repository.private && !permissions.some((name) => name in caller.permissions)) {
      throw new QueryError("Resource not accessible by integration", { type: "FORBIDDEN" });
    }
  }

  #complete(selection: FieldSelection, type: string, value: unknown, path: Path): unknown {
    if (value === null || value === undefined) return null;
    if (Array.isArray(value)) {
      return value.map((item, index) => this.#complete(selection, type, item, [...path, index]));
    }
    if (!selection.selections) return value;
    const { typename, source } =
      type in ABSTRACT ? (value as Typed) : { typename: type, source: value };
    return this.object(selection.selections, typename, source, path);
  }
}

// --- Requests ------------------------------------------------------------------------------------

const bodySchema = z.object({
  query: z.string(),
  operationName: z.string().nullish(),
  variables: z.record(z.string(), z.unknown()).nullish(),
});

function chooseOperation({ operations }: Document, name: string | null | undefined): Operation {
  const [first, second] = operations;
  const chosen = name ? operations.find((operation) => operation.name === name) : first;
  if (chosen && (name || !second)) return chosen;
  throw new QueryError(name ? `No operation named "${name}"` : "An operation name is required");
}

/** What the log and the failures need to know before the query runs. */
export function describeQuery(
  requestBody: unknown,
  world: World,
): { operation: string | undefined; repositories: readonly Repository[] } {
  const body = bodySchema.safeParse(requestBody);
  if (!body.success) return { operation: undefined, repositories: [] };
  try {
    const document = new Parser(body.data.query).document();
    const operation = chooseOperation(document, body.data.operationName);
    const variables = readVariables(operation, body.data.variables ?? {});
    const read = (type: string, value: Arguments[string] | undefined) =>
      [coerce(type, value, variables)].flat().map(String);
    const all = world.state().repositories;
    const found = operation.selections.flatMap((selection) => {
      if (selection.kind !== "field") return [];
      const { name, args } = selection;
      if (name === "repository") {
        const [owner = "", repository = ""] = [...read("ID", args.owner), ...read("ID", args.name)];
        return [world.findRepository(owner, repository)?.repository];
      }
      const ids = new Set(read("[ID]", name === "node" ? args.id : args.ids));
      return all.filter(({ id }) => ids.has(nodeId("Repository", id)));
    });
    const repositories = [...new Set(found.filter((item) => item !== undefined))];
    return { operation: operation.name, repositories };
  } catch (error) {
    // A wrong query gets its error when it runs.
    if (error instanceof QueryError) return { operation: undefined, repositories: [] };
    throw error;
  }
}

export interface GraphqlParts {
  readonly world: World;
  readonly contents: Contents;
  readonly limits: RateLimits;
  readonly hourlyLimit: (caller: Caller) => number;
}

function run(parts: GraphqlParts, call: Call, body: z.infer<typeof bodySchema>): Answer {
  const { world, contents, limits } = parts;
  const { caller, origins } = call;
  const document = new Parser(body.query).document();
  const operation = chooseOperation(document, body.operationName);
  const variables = readVariables(operation, body.variables ?? {});
  const root = operation.type === "query" ? "Query" : "Mutation";
  const checker = new Checker(document.fragments, variables);
  checker.check(operation.selections, root, 1);
  if (checker.nodes > MOST_NODES) {
    throw new QueryError(
      `This query requests up to ${checker.nodes} possible nodes which exceeds the maximum limit of ${MOST_NODES}.`,
      { type: "MAX_NODE_LIMIT_EXCEEDED" },
    );
  }

  const cost = Math.max(1, Math.round(checker.requests / REQUESTS_PER_POINT));
  const key = callerKey(caller);
  const before = limits.overview(key, "graphql", parts.hourlyLimit(caller));
  // One point was charged when the request came in, as for every request.
  limits.set(key, { resource: "graphql", used: before.used + cost - 1 });
  const { reset, ...numbers } = limits.overview(key, "graphql", parts.hourlyLimit(caller));
  const rateLimit = {
    ...numbers,
    cost,
    nodeCount: checker.nodes,
    resetAt: new Date(reset * SECOND).toISOString().replace(/\.\d+Z$/, "Z"),
  };
  const { fragments } = document;
  const runner = new Runner({ world, contents, caller, origins, variables, fragments, rateLimit });
  const data = runner.object(operation.selections, root, null, []);
  return {
    status: 200,
    body: { data, ...(runner.errors.length > 0 && { errors: runner.errors }) },
  };
}

export const graphqlRoute = (parts: GraphqlParts): Route => ({
  service: "api",
  method: "POST",
  path: "/graphql",
  kind: "graphql",
  callers: ["installation", "user"],
  resource: "graphql",
  isRead: true,
  handle(call) {
    const body = bodySchema.safeParse(call.body);
    if (!body.success) {
      return problem(400, "A query attribute must be specified and must be a string.");
    }
    try {
      return run(parts, call, body.data);
    } catch (error) {
      if (!(error instanceof QueryError)) throw error;
      return { status: 200, body: { errors: [errorBody(error)] } };
    }
  },
});

/** "If you exceed your primary rate limit, the response status will still be `200`." */
export function limitAnswer(answer: Answer): Answer {
  if (answer.headers?.["x-ratelimit-remaining"] !== "0" || "retry-after" in answer.headers) {
    return answer;
  }
  const { message } = z.object({ message: z.string() }).parse(answer.body);
  return { ...answer, status: 200, body: { errors: [{ type: "RATE_LIMITED", message }] } };
}
