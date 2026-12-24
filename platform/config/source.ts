import { readFileSync } from "node:fs";

/** The shape of `process.env`. */
export type Env = Readonly<Record<string, string | undefined>>;

/** What is wrong with one variable. `reason` never holds the value or the path of a file. */
export interface Problem {
  readonly variable: string;
  readonly reason: string;
}

/** A raw value, or the problem that stopped the reading. An unset variable has the value `undefined`. */
export type RawValue = { readonly value: string | undefined } | { readonly problem: Problem };

/** Reads one variable. Empty counts as unset, because Compose passes an unset variable as empty text. */
export function readVariable(env: Env, variable: string): RawValue {
  const value = env[variable] || undefined;
  return value !== undefined && isUnclean(value) ? unclean(variable) : { value };
}

/** Reads a secret from `NAME` or from the file that `NAME_FILE` names. Both at once are refused. */
export function readSecret(env: Env, variable: string): RawValue {
  const fileVariable = `${variable}_FILE`;
  const path = env[fileVariable] || undefined;
  if (path === undefined) return readVariable(env, variable);
  if (env[variable]) {
    const reason = `and ${fileVariable} are both set; set only one of them`;
    return { problem: { variable, reason } };
  }
  return readSecretFile(fileVariable, path);
}

/** Says why a file could not be read. Uses only the error code, because the message holds the path. */
export function unreadable(error: unknown): string {
  const code = error instanceof Error && "code" in error ? String(error.code) : "unknown error";
  return `names a file that cannot be read as expected (${code})`;
}

function readSecretFile(variable: string, path: string): RawValue {
  let content: string;
  try {
    content = new TextDecoder("utf-8", { fatal: true, ignoreBOM: true }).decode(readFileSync(path));
  } catch (error) {
    return { problem: { variable, reason: unreadable(error) } };
  }
  // Editors and `echo` end a file with one line end. More than one is not expected, so it is refused.
  const value = content.replace(/\r?\n$/, "");
  if (value === "") return { problem: { variable, reason: "names an empty file" } };
  return isUnclean(value) ? unclean(variable) : { value };
}

/** URL parsers drop such characters silently, and in a secret they are a copying mistake. */
const isUnclean = (value: string) => value !== value.trim() || /\p{Cc}/u.test(value);

const unclean = (variable: string): RawValue => ({
  problem: {
    variable,
    reason: "must not start or end with white space, or contain control characters",
  },
});
