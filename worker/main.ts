/** Entry point of the `worker` process. */
import { getConfig } from "@/platform/config";
import { openDatabase } from "@/platform/db";
import { connectionOptions } from "@/platform/db/address";
import { startLogging, startStep } from "@/platform/logging";
import { loadAppKey } from "@/platform/seal";
import { runWorker } from "./run";

startLogging("worker");

// Every signal goes on with the one stop: a second one neither cuts it short nor makes it longer.
const stopping = new AbortController();
for (const name of ["SIGTERM", "SIGINT"] as const) process.on(name, () => stopping.abort());

startStep(() => {
  const config = getConfig("worker");
  void runWorker({
    config,
    appKey: loadAppKey(config),
    database: openDatabase("worker", config),
    lockConnection: connectionOptions("worker", config.environment, config.databaseUrl),
    signal: stopping.signal,
    exit: (code) => process.exit(code),
  });
});
