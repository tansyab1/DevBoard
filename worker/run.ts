import type { ClientConfig } from "pg";
import { createSyncRuns } from "@/features/sync/application/runs";
import { runStore } from "@/features/sync/infrastructure/runs";
import { openJobsPool } from "@/platform/db";
import { startJobs } from "@/platform/jobs";
import { logger } from "@/platform/logging";
import { systemClock, type Clock, type Stop, type WorkerContext } from "./context";
import { connectGithub } from "./github";
import { startHealthServer } from "./health";
import { startHeartbeat } from "./heartbeat";
import { connectLock, TAKEOVER_WAIT_MS } from "./lock";
import { startMetrics } from "./metrics";
import { registerQueues } from "./register";
import { createTickClock } from "./tick-clock";

/** ADR-0004: active jobs get 25 seconds. */
const JOBS_STOP_MS = 25_000;
/** pg-boss and the pools can wait for a silent database for ever, so the process has its own limit. */
const STOP_LIMIT_MS = 28_000;

export interface WorkerOptions extends Pick<WorkerContext, "config" | "appKey" | "database"> {
  readonly lockConnection: ClientConfig;
  /** SIGTERM or SIGINT. */
  readonly signal: AbortSignal;
  /** Ends the process at once. */
  readonly exit: (code: number) => void;
  /** The rest is for tests. */
  readonly clock?: Clock;
  readonly log?: WorkerContext["log"];
  readonly healthPort?: number;
}

/** Runs until the signal, or until something fails. Calls `exit` and never rejects. */
export async function runWorker(options: WorkerOptions): Promise<void> {
  const { signal, exit, clock = systemClock, log = logger } = options;
  const stops: Stop[] = [];
  const ended = new AbortController();

  async function limitStop(): Promise<void> {
    log.info("the worker stops");
    try {
      await clock.wait(STOP_LIMIT_MS, ended.signal);
    } catch {
      return;
    }
    log.fatal("the worker did not stop in time");
    exit(1);
  }
  const stopping = new Promise<void>((resolve) => {
    const stop = () => {
      void limitStop();
      resolve();
    };
    signal.addEventListener("abort", stop, { once: true });
  });

  let code = 0;
  try {
    await start({ ...options, clock, log }, stops);
    await stopping;
  } catch (error) {
    if (!signal.aborted) {
      log.fatal("the worker did not start", {}, error);
      // Without a graceful stop: nothing has run for long, and the next start closes what is left.
      return exit(1);
    }
    if (!isAbort(error)) {
      log.error("a part of the worker did not start", {}, error);
      code = 1;
    }
  }

  for (const stop of stops.toReversed()) {
    try {
      await stop();
    } catch (error) {
      log.error("a part of the worker did not stop", {}, error);
      code = 1;
    }
  }
  ended.abort();
  log.info("the worker has stopped");
  exit(code);
}

const isAbort = (error: unknown) => error instanceof Error && error.name === "AbortError";

type StartOptions = WorkerOptions & Pick<WorkerContext, "clock" | "log">;

/** Adds to `stops` how to end each part. After the signal it starts nothing more and rejects. */
async function start(options: StartOptions, stops: Stop[]): Promise<void> {
  const { config, appKey, database, lockConnection, signal, exit, clock, log } = options;
  const ticks = createTickClock(clock.now);
  let isWorking = false;

  const server = await startHealthServer({
    environment: config.environment,
    port: options.healthPort,
    health: () => {
      if (ticks.isLate()) return "unavailable";
      return isWorking ? "ok" : "standby";
    },
  });
  stops.push(() => server.close());
  log.info("the health server listens", { port: server.port });
  signal.throwIfAborted();

  const lock = await connectLock({
    connection: lockConnection,
    clock,
    log,
    onLost: () => exit(1),
  });
  stops.push(() => lock.release());
  signal.throwIfAborted();
  await lock.acquire(signal);
  ticks.begin();
  log.info("the worker holds the lock");
  // The lock is free only after the last write has ended.
  stops.push(() => database.$client.end());
  const jobsPool = openJobsPool(config);
  stops.push(() => jobsPool.end());

  // Always, not only after a standby: the last holder may have lost its lock a moment ago (ADR-0004).
  await clock.wait(TAKEOVER_WAIT_MS, signal);

  const jobs = await startJobs({ pool: jobsPool, process: "worker", log });
  const stopJobs = () => jobs.stop({ timeoutMs: JOBS_STOP_MS });
  stops.push(stopJobs);
  signal.throwIfAborted();
  await jobs.prepareQueues();
  signal.throwIfAborted();
  const closed = await jobs.closeLeftJobs();
  log.info("the jobs of the last worker are closed", { closed });
  await createSyncRuns(runStore).stopLeftRuns(database);
  signal.throwIfAborted();

  const parts = { config, appKey, database, jobs, ticks, clock, log };
  const { stop: stopGithub, ...github } = connectGithub(parts);
  // Below pg-boss, so that the last jobs can still ask GitHub, and before the pool ends.
  stops.splice(stops.indexOf(stopJobs), 0, stopGithub);
  const context: WorkerContext = { ...parts, ...github };
  // Below both, so that the heartbeat goes on until the last job and the last pause have ended.
  stops.splice(stops.indexOf(stopGithub), 0, await startHeartbeat(context));
  signal.throwIfAborted();
  stops.push(await registerQueues(context));
  signal.throwIfAborted();
  stops.push(await startMetrics(context));
  isWorking = true;
  log.info("the worker works");
}
