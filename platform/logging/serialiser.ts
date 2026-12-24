import { constants } from "node:os";
import { types } from "node:util";

/** All that a log may say about an error. Never its message, its cause or another property. */
export interface SafeError {
  readonly class: string;
  /** A code of Node.js, from a fixed list. */
  readonly code?: string;
  readonly sqlState?: string;
  readonly constraint?: string;
  /** The HTTP status. */
  readonly status?: number;
  /** Places in the code, as `file:line:column`. */
  readonly frames: readonly string[];
}

const CODES = new Set([
  ...Object.keys(constants.errno),
  // Name lookup
  "ENOTFOUND",
  "EAI_AGAIN",
  // TLS
  "CERT_HAS_EXPIRED",
  "DEPTH_ZERO_SELF_SIGNED_CERT",
  "ERR_TLS_CERT_ALTNAME_INVALID",
  "SELF_SIGNED_CERT_IN_CHAIN",
  "UNABLE_TO_GET_ISSUER_CERT_LOCALLY",
  "UNABLE_TO_VERIFY_LEAF_SIGNATURE",
  // Node.js and its fetch
  "ABORT_ERR",
  "ERR_INVALID_ARG_TYPE",
  "ERR_INVALID_URL",
  "UND_ERR_ABORTED",
  "UND_ERR_BODY_TIMEOUT",
  "UND_ERR_CONNECT_TIMEOUT",
  "UND_ERR_HEADERS_TIMEOUT",
  "UND_ERR_SOCKET",
]);
const DEPRECATION_CODE = /^DEP\d{4}$/;
const CLASS_NAME = /^[A-Z][A-Za-z\d]{0,60}(?:Error|Exception|Warning)$|^(?:Error|Warning)$/;
/** Five characters with at least one digit, which no name of the code list has. */
const SQL_STATE = /^(?=.*\d)[\dA-Z]{5}$/;
const IDENTIFIER = /^[a-z_][a-z\d_]{0,62}$/;

const MAX_CAUSES = 5;
const MAX_FRAMES = 20;
const MAX_FRAME_LENGTH = 500;
const FRAME_START = "\n    at ";
/** The place in a frame. The name of the function is left out, because it can be a key of data. */
const FRAME_PLACE = /^(?:.* \(|async )?((?:node:|file:\/\/\/|\/)[^\s?#]+:\d+:\d+)\)?$/;

/** Reads a property of an unknown object. A getter or a proxy may throw. */
function read(target: unknown, key: string): unknown {
  try {
    return (target as Record<string, unknown> | null | undefined)?.[key];
  } catch {
    return undefined;
  }
}

const isObject = (value: unknown) => typeof value === "object" && value !== null;

/** True for errors of every realm, and for objects that carry a stack like one. */
export const isErrorLike = (value: unknown): boolean =>
  types.isNativeError(value) || (isObject(value) && typeof read(value, "stack") === "string");

/** The one serialiser for every error (architecture §8). Accepts any value and never throws. */
export function serialiseError(error: unknown): SafeError {
  if (!isObject(error)) return { class: typeof error, frames: [] };
  const chain = causesOf(error);
  return {
    class: classOf(error),
    ...firstOf(chain, codeOf),
    ...firstOf(chain, databaseCodeOf),
    ...firstOf(chain, statusOf),
    frames: framesOf(error),
  };
}

/** The error and its causes. Drizzle and `fetch` keep the useful code in the cause. */
function causesOf(error: unknown): unknown[] {
  const chain: unknown[] = [];
  for (let next = error; isObject(next) && chain.length < MAX_CAUSES; next = read(next, "cause")) {
    chain.push(next);
  }
  return chain;
}

function firstOf<T>(chain: unknown[], find: (error: unknown) => T | undefined): T | undefined {
  for (const error of chain) {
    const found = find(error);
    if (found) return found;
  }
  return undefined;
}

function classOf(error: unknown): string {
  // The name of an error of `pg` is "error", so its constructor is asked as well.
  const names = [read(error, "name"), read(read(error, "constructor"), "name")];
  return names.find(isClassName) ?? "Error";
}

const isClassName = (name: unknown): name is string =>
  typeof name === "string" && CLASS_NAME.test(name);

function codeOf(error: unknown): Pick<SafeError, "code"> | undefined {
  const code = read(error, "code");
  if (typeof code !== "string") return undefined;
  return CODES.has(code) || DEPRECATION_CODE.test(code) ? { code } : undefined;
}

function databaseCodeOf(error: unknown): Pick<SafeError, "sqlState" | "constraint"> | undefined {
  const sqlState = read(error, "code");
  if (typeof sqlState !== "string" || !SQL_STATE.test(sqlState)) return undefined;
  const constraint = read(error, "constraint");
  return typeof constraint === "string" && IDENTIFIER.test(constraint)
    ? { sqlState, constraint }
    : { sqlState };
}

function statusOf(error: unknown): Pick<SafeError, "status"> | undefined {
  const status = [read(error, "status"), read(error, "statusCode")].find(isStatus);
  return status === undefined ? undefined : { status };
}

const isStatus = (value: unknown): value is number =>
  typeof value === "number" && Number.isInteger(value) && value >= 100 && value <= 599;

function framesOf(error: unknown): string[] {
  const stack = read(error, "stack");
  const message = read(error, "message");
  if (typeof stack !== "string" || typeof message !== "string") return [];
  return afterMessage(stack, message)
    .split("\n", MAX_FRAMES + 1)
    .flatMap((line) => placeOf(line.trimStart()) ?? []);
}

/**
 * The part of the stack behind the message. The message can hold lines that look like frames, so
 * nothing is used when it is not found where V8 puts it, for example after a later change.
 */
function afterMessage(stack: string, message: string): string {
  const start = stack.indexOf(message);
  const head = stack.slice(0, message === "" ? stack.indexOf(FRAME_START) : start);
  const isExpected = message === "" ? /^[^\n:]*(?:: )?$/.test(head) : /^(?:[^\n]*: )?$/.test(head);
  const rest = stack.slice(head.length + message.length);
  return start >= 0 && isExpected && rest.startsWith(FRAME_START) ? rest : "";
}

function placeOf(line: string): string | undefined {
  if (!line.startsWith("at ") || line.length > MAX_FRAME_LENGTH) return undefined;
  const place = FRAME_PLACE.exec(line.slice("at ".length))?.[1];
  return place && relative(place.replace(/^file:\/\//, ""));
}

/** Paths outside the installation can hold the name of a person, so only their last part is kept. */
function relative(place: string): string {
  if (place.startsWith("node:")) return place;
  const packages = place.lastIndexOf("/node_modules/");
  if (packages >= 0) return place.slice(packages + 1);
  const root = `${process.cwd()}/`;
  return place.startsWith(root)
    ? place.slice(root.length)
    : place.slice(place.lastIndexOf("/") + 1);
}
