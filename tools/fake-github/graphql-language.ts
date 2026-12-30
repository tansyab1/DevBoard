/**
 * The language of GraphQL: errors, words and syntax. It knows nothing of GitHub.
 *
 * Specification: https://spec.graphql.org/October2021/ (written from knowledge of the language, not
 * compared with the text).
 * Simplified: no descriptions, no type definitions, and the indentation of a block string stays.
 */
import { z } from "zod";

// --- Errors --------------------------------------------------------------------------------------

interface Location {
  readonly line: number;
  readonly column: number;
}
interface ErrorDetails {
  readonly type?: string;
  readonly code?: string;
  readonly at?: Location | undefined;
}

/** A fault of the query, or of one field while it runs. */
export class QueryError extends Error {
  readonly details: ErrorDetails;
  constructor(message: string, details: ErrorDetails = {}) {
    super(message);
    this.details = details;
  }
}

export const errorBody = (
  { message, details }: QueryError,
  path?: readonly (string | number)[],
) => ({
  ...(details.type !== undefined && { type: details.type }),
  ...(path && { path }),
  ...(details.code !== undefined && { extensions: { code: details.code } }),
  ...(details.at && { locations: [details.at] }),
  message,
});

// --- Parser --------------------------------------------------------------------------------------

export type Value =
  | { readonly kind: "variable"; readonly name: string }
  | { readonly kind: "int" | "float"; readonly value: number }
  /** `isJson` marks a variable, where an enum is a string too. */
  | { readonly kind: "string"; readonly value: string; readonly isJson?: boolean }
  | { readonly kind: "boolean"; readonly value: boolean }
  | { readonly kind: "enum"; readonly value: string }
  | { readonly kind: "null" }
  | { readonly kind: "list"; readonly items: readonly Value[] }
  | { readonly kind: "object"; readonly fields: Readonly<Record<string, Value>> };
export type Arguments = Readonly<Record<string, Value>>;
interface Directive {
  readonly name: string;
  readonly args: Arguments;
}
interface Common {
  readonly directives: readonly Directive[];
  readonly at: Location;
}
export type Selection =
  | (Common & {
      readonly kind: "field";
      readonly key: string;
      readonly name: string;
      readonly args: Arguments;
      readonly selections: readonly Selection[] | undefined;
    })
  | (Common & { readonly kind: "spread"; readonly name: string })
  | (Common & {
      readonly kind: "inline";
      readonly on: string | undefined;
      readonly selections: readonly Selection[];
    });
export type FieldSelection = Extract<Selection, { kind: "field" }>;
export interface Operation {
  readonly type: string;
  readonly name: string | undefined;
  readonly variables: readonly { name: string; type: string; fallback: Value | undefined }[];
  readonly selections: readonly Selection[];
}
export interface Fragment {
  readonly on: string;
  readonly selections: readonly Selection[];
}
export interface Document {
  readonly operations: readonly Operation[];
  readonly fragments: ReadonlyMap<string, Fragment>;
}

const TOKEN =
  /[\s,\uFEFF]+|#[^\n\r]*|(?<block>"""(?:\\"""|[^])*?""")|(?<string>"(?:\\.|[^"\\\n])*")|(?<number>-?\d+(?:\.\d+)?(?:[eE][+-]?\d+)?)|(?<name>[A-Za-z_]\w*)|(?<mark>\.\.\.|[!$&():=@[\]{|}])/y;
interface Token {
  readonly kind: "block" | "string" | "number" | "name" | "mark" | "end";
  readonly text: string;
  readonly at: Location;
}

function tokenize(source: string): readonly Token[] {
  const pattern = new RegExp(TOKEN);
  const tokens: Token[] = [];
  const locate = (index: number): Location => {
    const lines = source.slice(0, index).split("\n");
    return { line: lines.length, column: (lines.at(-1)?.length ?? 0) + 1 };
  };
  while (pattern.lastIndex < source.length) {
    const start = pattern.lastIndex;
    const groups = pattern.exec(source)?.groups;
    if (!groups) {
      const at = locate(start);
      throw new QueryError(`Parse error on ${JSON.stringify(source[start])}`, { at });
    }
    const [kind, text] = Object.entries(groups).find(([, value]) => value !== undefined) ?? [];
    if (text !== undefined) tokens.push({ kind: kind as Token["kind"], text, at: locate(start) });
  }
  return [...tokens, { kind: "end", text: "end of file", at: locate(source.length) }];
}

export class Parser {
  readonly #tokens: readonly Token[];
  #position = 0;

  constructor(source: string) {
    this.#tokens = tokenize(source);
  }

  get #token(): Token {
    const token = this.#tokens[this.#position];
    if (!token) throw new QueryError("Parse error on end of file");
    return token;
  }

  #fail(): never {
    throw new QueryError(`Parse error on ${JSON.stringify(this.#token.text)}`, {
      at: this.#token.at,
    });
  }

  #is = (mark: string): boolean => this.#token.kind === "mark" && this.#token.text === mark;

  #take(mark: string): boolean {
    if (!this.#is(mark)) return false;
    this.#position += 1;
    return true;
  }

  #expect(mark: string): void {
    if (!this.#take(mark)) this.#fail();
  }

  #name(): string {
    const { kind, text } = this.#token;
    if (kind !== "name") this.#fail();
    this.#position += 1;
    return text;
  }

  /** One or more parts between two marks. */
  #between<T>(open: string, close: string, part: () => T): readonly T[] {
    this.#expect(open);
    const parts = [part()];
    while (!this.#take(close)) parts.push(part());
    return parts;
  }

  document(): Document {
    const operations: Operation[] = [];
    const fragments = new Map<string, Fragment>();
    do {
      if (this.#token.kind === "name" && this.#token.text === "fragment") {
        this.#position += 1;
        const name = this.#name();
        if (this.#name() !== "on") this.#fail();
        const on = this.#name();
        this.#directives();
        fragments.set(name, { on, selections: this.#selections() });
      } else {
        operations.push(this.#operation());
      }
    } while (this.#token.kind !== "end");
    return { operations, fragments };
  }

  #operation(): Operation {
    if (this.#is("{")) {
      return { type: "query", name: undefined, variables: [], selections: this.#selections() };
    }
    const type = this.#name();
    if (!["query", "mutation", "subscription"].includes(type)) this.#fail();
    const name = this.#token.kind === "name" ? this.#name() : undefined;
    const variables = this.#is("(")
      ? this.#between("(", ")", () => {
          this.#expect("$");
          const variable = this.#name();
          this.#expect(":");
          const kind = this.#type();
          return {
            name: variable,
            type: kind,
            fallback: this.#take("=") ? this.#value() : undefined,
          };
        })
      : [];
    this.#directives();
    return { type, name, variables, selections: this.#selections() };
  }

  #type(): string {
    let type: string;
    if (this.#take("[")) {
      type = `[${this.#type()}]`;
      this.#expect("]");
    } else {
      type = this.#name();
    }
    return this.#take("!") ? `${type}!` : type;
  }

  #selections = (): readonly Selection[] => this.#between("{", "}", () => this.#selection());

  #selection(): Selection {
    const { at } = this.#token;
    if (this.#take("...")) {
      if (this.#token.kind === "name" && this.#token.text !== "on") {
        return { kind: "spread", name: this.#name(), directives: this.#directives(), at };
      }
      const on = this.#token.kind === "name" ? (this.#name(), this.#name()) : undefined;
      const directives = this.#directives();
      return { kind: "inline", on, directives, selections: this.#selections(), at };
    }
    const key = this.#name();
    const name = this.#take(":") ? this.#name() : key;
    const args = this.#arguments();
    const directives = this.#directives();
    const selections = this.#is("{") ? this.#selections() : undefined;
    return { kind: "field", key, name, args, directives, selections, at };
  }

  #arguments(): Arguments {
    return this.#is("(") ? Object.fromEntries(this.#between("(", ")", () => this.#argument())) : {};
  }

  #argument(): [string, Value] {
    const name = this.#name();
    this.#expect(":");
    return [name, this.#value()];
  }

  #directives(): readonly Directive[] {
    const directives: Directive[] = [];
    while (this.#take("@")) directives.push({ name: this.#name(), args: this.#arguments() });
    return directives;
  }

  #value(): Value {
    if (this.#take("$")) return { kind: "variable", name: this.#name() };
    if (this.#take("[")) {
      const items: Value[] = [];
      while (!this.#take("]")) items.push(this.#value());
      return { kind: "list", items };
    }
    if (this.#take("{")) {
      const fields: [string, Value][] = [];
      while (!this.#take("}")) fields.push(this.#argument());
      return { kind: "object", fields: Object.fromEntries(fields) };
    }
    const { kind, text } = this.#token;
    if (kind === "mark" || kind === "end") this.#fail();
    this.#position += 1;
    if (kind === "block") return { kind: "string", value: text.slice(3, -3).trim() };
    if (kind === "string") return { kind: "string", value: this.#unescape(text) };
    if (kind === "number") {
      return { kind: /^-?\d+$/.test(text) ? "int" : "float", value: Number(text) };
    }
    if (text === "true" || text === "false") return { kind: "boolean", value: text === "true" };
    return text === "null" ? { kind: "null" } : { kind: "enum", value: text };
  }

  /** The escapes of GraphQL are those of JSON. */
  #unescape(text: string): string {
    try {
      return z.string().parse(JSON.parse(text));
    } catch {
      throw new QueryError(`Parse error on ${text}: bad escape`);
    }
  }
}
