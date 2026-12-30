import pino from "pino";
import { serialiseError } from "./serialiser";
import { scrubFields, scrubMessage } from "./scrub";

/** Internal IDs, counts, codes and route templates. No name, path, query or header value. */
export type LogFields = Readonly<
  Record<string, string | number | bigint | boolean | null | undefined>
>;

/** Only a literal. A type with infinitely many texts, such as `string`, has no required key. */
type Constant<M extends string> = Record<never, never> extends Record<M, unknown> ? never : M;

/** Writes one line. `error` takes any thrown value and is reduced to class, codes and frames. */
type LogMethod = <const M extends string>(
  message: Constant<M>,
  fields?: LogFields,
  ...error: [error?: unknown]
) => void;

export interface Logger {
  readonly debug: LogMethod;
  readonly info: LogMethod;
  readonly warn: LogMethod;
  readonly error: LogMethod;
  readonly fatal: LogMethod;
  /** For security events: written at every `LOG_LEVEL`. */
  readonly audit: LogMethod;
  /** A logger that adds these fields to every line. */
  child(fields: LogFields): Logger;
}

type Output = pino.Logger<"audit">;

/** Above `fatal` (60), the strictest value of `LOG_LEVEL`. */
const AUDIT_LEVEL = 70;

const createOutput = (stream?: pino.DestinationStream): Output =>
  pino(
    {
      // No process ID and no host name.
      base: null,
      customLevels: { audit: AUDIT_LEVEL },
      formatters: { level: (label) => ({ level: label }) },
      timestamp: pino.stdTimeFunctions.isoTime,
    },
    // A synchronous stream, so that the last line is written before process.exit().
    stream ?? pino.destination({ dest: 1, sync: true }),
  );

function loggerOn(output: Output, bound: LogFields): Logger {
  const method =
    (level: "debug" | "info" | "warn" | "error" | "fatal" | "audit"): LogMethod =>
    (message, fields, ...error) => {
      const thrown = error.length > 0 ? { err: serialiseError(error[0]) } : {};
      output[level]({ ...bound, ...scrubFields(fields), ...thrown }, scrubMessage(message));
    };
  return {
    debug: method("debug"),
    info: method("info"),
    warn: method("warn"),
    error: method("error"),
    fatal: method("fatal"),
    audit: method("audit"),
    child: (fields) => loggerOn(output, { ...bound, ...scrubFields(fields) } as LogFields),
  };
}

/** A logger with its own output and level, for tests. */
export function createLogger(write: (line: string) => void, level: pino.Level = "info"): Logger {
  const output = createOutput({ write });
  output.level = level;
  return loggerOn(output, {});
}

/** Next.js bundles this module more than once. All copies must share one level. */
const SHARED = Symbol.for("devboard.logging.output");
const shared = globalThis as { [SHARED]?: Output };
const processOutput = (shared[SHARED] ??= createOutput());

/** The logger of this process. Writes JSON lines to standard output. */
export const logger = loggerOn(processOutput, {});

export function setLogLevel(level: pino.Level): void {
  processOutput.level = level;
}
