import type { KeyObject } from "node:crypto";
import { setTimeout as sleep } from "node:timers/promises";
import type { Config } from "@/platform/config";
import type { Database } from "@/platform/db";
import type { GithubGateway } from "@/platform/github/gateway";
import type { InstallationTokens } from "@/platform/github/tokens";
import type { Jobs } from "@/platform/jobs";
import type { Logger } from "@/platform/logging";
import type { TickClock } from "./tick-clock";

/** Time that a test can move. */
export interface Clock {
  /** Milliseconds that only go up. Not a date. */
  readonly now: () => number;
  /** Rejects with an `AbortError` when the signal comes first. */
  readonly wait: (ms: number, signal: AbortSignal) => Promise<void>;
}

export const systemClock: Clock = {
  now: () => performance.now(),
  wait: (ms, signal) => sleep(ms, undefined, { signal }),
};

/** Ends what a part of the worker has started. */
export type Stop = () => void | Promise<void>;

/** What each part of the worker gets. It exists only while this process holds the lock. */
export interface WorkerContext {
  readonly config: Config<"worker">;
  /** The private key of the GitHub App. */
  readonly appKey: KeyObject;
  readonly database: Database;
  /** The only one of the process: its breaker and its pace are in memory. */
  readonly gateway: GithubGateway;
  /** The only memory for tokens, so that `drop()` reaches each of them. The gateway asks it for them. */
  readonly tokens: InstallationTokens;
  readonly jobs: Jobs;
  readonly ticks: TickClock;
  readonly clock: Clock;
  readonly log: Logger;
}

/** Starts one part. `run.ts` calls each once, only while this process holds the lock. */
export type StartPart = (context: WorkerContext) => Promise<Stop>;
