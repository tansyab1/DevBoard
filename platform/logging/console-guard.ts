import type { Logger } from "./logger";
import { isErrorLike } from "./serialiser";

type Level = "debug" | "info" | "warn" | "error";

/** Every method of `console` that prints its arguments. `assert` is added below. */
const LEVELS = {
  error: "error",
  warn: "warn",
  log: "info",
  info: "info",
  dir: "info",
  dirxml: "info",
  table: "info",
  group: "info",
  groupCollapsed: "info",
  count: "info",
  countReset: "info",
  timeEnd: "info",
  timeLog: "info",
  debug: "debug",
  trace: "debug",
} as const satisfies Partial<Record<keyof Console, Level>>;

/**
 * Replaces everything that prints without the logger: `console`, which Next.js and libraries use,
 * and the texts of Node.js for uncaught errors and warnings (architecture §8). Errors go through the
 * serialiser, and other output becomes a fixed notice. Call it once, before other code runs.
 */
export function guardOutput(logger: Logger, { exitOnCrash }: { exitOnCrash: boolean }): void {
  const report = (level: Level, values: readonly unknown[]) => {
    const errors = values.filter(isErrorLike);
    if (errors.length === 0) logger[level]("console output withheld");
    for (const error of errors) logger[level]("error on the console", {}, error);
  };
  const methods = Object.entries(LEVELS).map(([name, level]) => [
    name,
    (...values: unknown[]) => report(level, values),
  ]);
  Object.assign(console, Object.fromEntries(methods), {
    assert: (condition: unknown, ...values: unknown[]) => {
      if (!condition) report("error", values);
    },
  });

  process.on("uncaughtException", (error: unknown) => {
    logger.error("uncaught exception", {}, error);
    if (exitOnCrash) process.exit(1);
  });
  process.on("unhandledRejection", (reason) => {
    logger.error("unhandled rejection", {}, reason);
    if (exitOnCrash) process.exit(1);
  });
  // The listener of Node.js prints the text of the warning and does not use the console.
  process.removeAllListeners("warning");
  process.on("warning", (warning) => logger.warn("process warning", {}, warning));
}
