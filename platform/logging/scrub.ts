import { isErrorLike, serialiseError } from "./serialiser";

const REDACTED = "[redacted]";
const WITHHELD = "[withheld]";
const MAX_TEXT = 4_000;

/** Names whose value is a secret, compared without case and separators. */
const SECRET_NAME =
  /authorization|cookie|token|secret|key|password|passwd|credential|signature|session|csrf|jwt/;
/** Names whose value holds repository names, search text or content (architecture §8). */
const PRIVATE_NAME =
  /^(?:url|uri|href|path|pathname|query|search|referr?er|headers?|body|message)$/;
const FIELD_NAME = /^[\w.-]{1,64}$/;
/** pino writes these. A second value would replace the first one in most readers. */
const RESERVED = new Set(["level", "time", "msg"]);

const SECRET_TEXT = [
  /-----BEGIN[^]*/g,
  /(?:gh[a-z]_|github_pat_)[\w-]+(?:\.[\w-]+)*/gi,
  /\beyJ[\w-]+(?:\.[\w-]*)+/g,
  /\b(?:bearer|basic)\s+\S+/gi,
];
/** An address can hold a password, a repository name or a query, so nothing of it is kept. */
const ADDRESS = /\b[a-z][a-z\d+.-]*:\/\/\S+/gi;
/** Control and format characters and line separators can fake a new entry in a terminal or viewer. */
const UNPRINTABLE = /[\p{Cc}\p{Cf}\u2028\u2029]+/gu;

/** Text without secrets, addresses and line breaks. Long text is not cut, but left out. */
export function scrubText(text: string): string {
  if (text.length > MAX_TEXT) return "[long text withheld]";
  return SECRET_TEXT.reduce((result, pattern) => result.replace(pattern, REDACTED), text)
    .replace(ADDRESS, "[address withheld]")
    .replace(UNPRINTABLE, " ");
}

/** A copy of the fields that is safe to print. Accepts any value and never throws. */
export function scrubFields(fields: object): Record<string, unknown> {
  if (isErrorLike(fields)) return { err: serialiseError(fields) };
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
  const plainName = name.toLowerCase().replace(/[_.-]/g, "");
  if (SECRET_NAME.test(plainName)) return REDACTED;
  if (PRIVATE_NAME.test(plainName)) return WITHHELD;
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

/** Getters and proxies may throw. */
function attempt<T>(action: () => T, fallback: T): T {
  try {
    return action();
  } catch {
    return fallback;
  }
}
