import { ConfigError, getConfig } from "@/platform/config";
import { guardOutput } from "./console-guard";
import { logger, setLogLevel } from "./logger";

/**
 * The first call of `web` and `worker`. Guards all output, checks the configuration and sets the log
 * level.
 */
export function startLogging(processName: "web" | "worker"): void {
  // Next.js has listeners of its own and keeps serving after a stray error. The worker restarts.
  guardOutput(logger, { exitOnCrash: processName === "worker" });
  startStep(() => setLogLevel(getConfig(processName).logLevel));
}

/**
 * Runs one step of the start, after `startLogging()`. If it fails, for example with a wrong
 * configuration, this prints the names of the variables and ends the process with 1, because Next.js
 * would keep running after an error.
 */
export function startStep(step: () => unknown): void {
  try {
    step();
  } catch (error) {
    // The message of a ConfigError names variables and never holds a value.
    if (error instanceof ConfigError) {
      logger.fatal("the process did not start", { reason: error.message });
    } else {
      logger.fatal("the process did not start", {}, error);
    }
    process.exit(1);
  }
}
