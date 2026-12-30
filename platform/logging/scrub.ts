import { isErrorLike, serialiseError } from "./serialiser";

const REDACTED = "[redacted]";
const WITHHELD = "[withheld]";
const MAX_TEXT = 4_000;

const SECRET_PART =
  "authorization|cookie|token|secret|key|password|passwd|passphrase|credential|signature|session|csrf|jwt";
/** Too short to look for inside other words, such as `author` or `passed`. */
const SECRET_WORD = "auth|dsn|pass|pat|pwd";

/** Names whose value is a secret. The first is compared without case and separators. */
const SECRET_NAME = new RegExp(SECRET_PART);
const SECRET_LAST_WORD = new RegExp(`^(?:${SECRET_WORD})$`);
/**
 * Names whose value holds repository names, search text or content (architecture §8). It is compared
 * with the last word too: `requestUrl`, `DATABASE_URL`.
 */
const PRIVATE_NAME =
  /^(?:url|uri|href|path|pathname|query|search|referr?er|headers?|body|message)$/;
const FIELD_NAME = /^[\w.-]{1,64}$/;
/** pino writes these. A second value would replace the first one in most readers. */
const RESERVED = new Set(["level", "time", "msg"]);

/** `client_secret=…`, `Cookie: …`. Nobody knows where such a value ends, so the rest goes too. */
const SECRET_PAIR = new RegExp(
  `(?:(?:${SECRET_PART})[\\w-]{0,40}|(?<![a-z])(?:${SECRET_WORD})(?![a-z]))["']?\\s{0,9}[:=][^]*`,
  "gi",
);
const SECRET_TEXT = [
  /-----BEGIN[^]*/g,
  /(?:gh[a-z]_|github_pat_)[\w-]+(?:\.[\w-]+)*/gi,
  /\beyJ[\w-]+(?:\.[\w-]*)+/g,
  /\b(?:bearer|basic)\s+\S+/gi,
  SECRET_PAIR,
];
/** An address can hold a password, a repository name or a query, so nothing of it is kept. */
const ADDRESS = /(?:[a-z][a-z\d+.-]{0,30})?:\/\/\S+/gi;
const ADDRESS_WITHHELD = "[address withheld]";
/** Control and format characters and line separators can fake a new entry in a terminal or viewer. */
const UNPRINTABLE = /[\p{Cc}\p{Cf}\u2028\u2029]+/gu;

/** Text without secrets, addresses and line breaks. Long text is not cut, but left out. */
export function scrubText(text: string): string {
  if (text.length > MAX_TEXT) return "[long text withheld]";
  return SECRET_TEXT.reduce(
    (result, pattern) => result.replace(pattern, REDACTED),
    withoutPassword(text),
  )
    .replace(ADDRESS, ADDRESS_WITHHELD)
    .replace(UNPRINTABLE, " ");
}

/** A password can hold spaces, so an address with one ends behind the last `@` of the text. */
function withoutPassword(text: string): string {
  const start = text.search(ADDRESS);
  const at = text.lastIndexOf("@");
  if (start < 0 || at < start) return text;
  return text.slice(0, start) + ADDRESS_WITHHELD + text.slice(at).replace(/^\S+/, "");
}

/** The message of a line. The types allow only a literal, but nothing else may print or throw. */
export const scrubMessage = (message: unknown): string =>
  typeof message === "string" ? scrubText(message) : WITHHELD;

/** A copy of the fields that is safe to print. Accepts any value and never throws. */
export function scrubFields(fields: unknown): Record<string, unknown> {
  if (fields === undefined || fields === null) return {};
  if (isErrorLike(fields)) return { err: serialiseError(fields) };
  // `Object.keys` of a text or a list gives its positions, and the parts would escape the patterns.
  if (typeof fields !== "object" || Array.isArray(fields)) return { fields: WITHHELD };
  const names = attempt(() => Object.keys(fields), []);
  return Object.fromEntries(
    names
      .filter((name) => FIELD_NAME.test(name) && !RESERVED.has(name))
      .map((name) => [
        name,
        attempt(() => scrubField(name, (fields as Record<string, unknown>)[name]), WITHHELD),
      ]),
  );
}

function scrubField(name: string, value: unknown): unknown {
  if (value === undefined || value === null) return value;
  if (isErrorLike(value)) return serialiseError(value);
  const words = wordsOf(name);
  const [plainName, lastWord] = [words.join(""), words.at(-1) ?? ""];
  if (SECRET_NAME.test(plainName) || SECRET_LAST_WORD.test(lastWord)) return REDACTED;
  if (PRIVATE_NAME.test(plainName) || PRIVATE_NAME.test(lastWord)) return WITHHELD;
  switch (typeof value) {
    case "string":
      return scrubText(value);
    case "bigint":
      return value.toString();
    case "number":
    case "boolean":
      return value;
    default:
      return WITHHELD;
  }
}

/** The words of a name in camelCase, snake_case, kebab-case or with dots, in lower case. */
const wordsOf = (name: string): string[] =>
  name
    .replace(/([a-z\d])([A-Z])|([A-Z])(?=[A-Z][a-z])/g, "$1$3_$2")
    .toLowerCase()
    .split(/[_.-]+/)
    .filter((word) => word !== "");

/** Getters and proxies may throw. */
function attempt<T>(action: () => T, fallback: T): T {
  try {
    return action();
  } catch {
    return fallback;
  }
}
