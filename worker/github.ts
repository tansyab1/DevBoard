import { readInstanceState, writeWithLock } from "@/platform/db/instance-lock";
import { createGateway, type GithubGateway } from "@/platform/github/gateway";
import { createInstallationTokens, type InstallationTokens } from "@/platform/github/tokens";
import { createOutboundFetch, OutboundError, type OutboundFetch } from "@/platform/http/outbound";
import { JOBS } from "@/platform/jobs";
import { metrics as processMetrics, type Metrics } from "@/platform/metrics";
import type { Stop, WorkerContext } from "./context";

type RequestMetrics = Pick<Metrics, "githubRequestEnded">;

interface GithubOptions extends Pick<
  WorkerContext,
  "config" | "appKey" | "database" | "clock" | "log"
> {
  readonly jobs: Pick<WorkerContext["jobs"], "send">;
  /** The rest is for tests. The date in milliseconds. */
  readonly now?: () => number;
  /** From 0 to below 1. */
  readonly random?: () => number;
  readonly fetch?: OutboundFetch;
  readonly metrics?: RequestMetrics;
}

export interface GithubConnection {
  readonly gateway: GithubGateway;
  readonly tokens: InstallationTokens;
  /** Ends every wait: of the budget, of a pause and of a test. Called when the last job has ended. */
  readonly stop: Stop;
}

/** Nothing left with these errors. */
const isUnsent = (error: unknown): boolean =>
  error instanceof OutboundError && ["not_allowed", "invalid_request"].includes(error.code);

/** Counts every request to GitHub, also those for a token. */
const counted =
  (fetch: OutboundFetch, metrics: RequestMetrics): OutboundFetch =>
  async (url, init) => {
    try {
      const response = await fetch(url, init);
      metrics.githubRequestEnded(response.status);
      return response;
    } catch (error) {
      if (!isUnsent(error)) metrics.githubRequestEnded(null);
      throw error;
    }
  };

/**
 * The one gateway of the process and the one memory for its tokens. Both exist only while this process
 * holds the lock, because the state of the breaker and the pace are in memory (ADR-0004, ADR-0005).
 */
export function connectGithub(options: GithubOptions): GithubConnection {
  const { config, appKey, database, jobs, clock, log } = options;
  const { now = Date.now, random = Math.random, metrics = processMetrics } = options;
  const fetch = counted(options.fetch ?? createOutboundFetch(config), metrics);
  const stopping = new AbortController();
  const tokens = createInstallationTokens({ config, appKey, database, fetch, now });

  /** Without this one, the next tick of the schedule goes on with the sync. */
  async function queueTick(): Promise<void> {
    try {
      const { dataGeneration } = await readInstanceState(database);
      await writeWithLock(
        database,
        { lock: "key share", generation: dataGeneration },
        (transaction) => jobs.send(transaction, JOBS.scheduleTick, null),
      );
    } catch (error) {
      log.error("The tick after a pause is not queued", {}, error);
    }
  }

  const gateway = createGateway({
    config,
    fetch,
    tokens,
    database,
    random,
    log,
    clock: {
      now,
      wait: (ms, signal) =>
        clock.wait(ms, signal ? AbortSignal.any([signal, stopping.signal]) : stopping.signal),
    },
    onResume: () => void queueTick(),
  });
  return { gateway, tokens, stop: () => stopping.abort() };
}
