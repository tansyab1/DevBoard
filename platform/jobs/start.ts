import type { Pool } from "pg";
import { PgBoss } from "pg-boss";
import type { LockedTransaction } from "@/platform/db/instance-lock";
import { logger, type Logger } from "@/platform/logging";
import { bossDatabase } from "./boss-database";
import type { JobDefinition, JobHandler, JobSettings } from "./define-job";
import { JobFailure } from "./errors";
import { logEvents } from "./events";
import { JOBS } from "./queues";
import { runJob } from "./run-job";
import { sendJob, type SendOptions, type SendResult } from "./send";
import { bossSettings, queueSettings, RETENTION, type JobProcess } from "./settings";

export interface JobsOptions {
  /** The caller owns it, gives it its limits, and ends it after `stop()`. */
  readonly pool: Pool;
  /** `worker` also cleans up and sends scheduled jobs, so start it only with the single-worker lock. */
  readonly process: JobProcess;
  readonly log?: Logger;
  /** For tests. */
  readonly definitions?: readonly JobSettings[] | undefined;
}

export interface Jobs {
  /**
   * Queues a job in this transaction, or joins the one that waits. Fails if the transaction holds no lock
   * on `instance_state`, and if the payload does not fit.
   */
  send<P>(
    transaction: LockedTransaction,
    job: JobDefinition<P>,
    payload: P,
    options?: SendOptions,
  ): Promise<SendResult>;
  /** Creates every queue and brings the settings of existing ones up to date. For each start. */
  prepareQueues(): Promise<void>;
  /** Closes what a killed worker has left, with the code `worker_stopped`. Before the first `work()`. */
  closeLeftJobs(): Promise<number>;
  /** Starts the workers of one queue. */
  work(handler: JobHandler): Promise<void>;
  /** Sets the one schedule of a queue, in UTC. A missed time is not made up for. */
  schedule(job: JobSettings, cron: string): Promise<void>;
  /** Fetches nothing more, and ends the jobs that still run after this time. Can wait for the database. */
  stop(options?: { readonly timeoutMs?: number }): Promise<void>;
}

/** ADR-0004: the interactive queues poll every second. */
const POLL_SECONDS = 1;
const STOP_TIMEOUT_MS = 25_000;
/** pg-boss makes this queue itself, with one finished row for each scheduled job. */
const SCHEDULE_MARKERS = "__pgboss__send-it";

/**
 * Starts pg-boss. The first `send()` of a process would otherwise need a second connection, and several at
 * once could block the pool, so there is no `Jobs` before the start is complete.
 */
export async function startJobs(options: JobsOptions): Promise<Jobs> {
  const { pool, process, log = logger, definitions = Object.values(JOBS) } = options;
  const boss = new PgBoss({ db: bossDatabase(pool, log), ...bossSettings(process) });
  logEvents(boss, log);
  await boss.start();

  return {
    send: (transaction, job, payload, sendOptions) =>
      sendJob(boss, transaction, job, payload, sendOptions),

    async prepareQueues() {
      for (const job of definitions) {
        await boss.createQueue(job.queue, { policy: job.policy, ...queueSettings(job) });
        // createQueue() leaves an existing queue as it is.
        await boss.updateQueue(job.queue, queueSettings(job));
      }
      if (process === "worker") await boss.updateQueue(SCHEDULE_MARKERS, RETENTION);
    },

    async closeLeftJobs() {
      let closed = 0;
      for (const { queue } of definitions) {
        for (const { id } of await boss.findJobs(queue, { where: { state: "active" } })) {
          await boss.fail(queue, id, new JobFailure("worker_stopped", id));
          closed += 1;
        }
      }
      return closed;
    },

    async work(handler) {
      const { queue, workers } = handler.job;
      const settings = {
        batchSize: 1,
        localConcurrency: workers,
        pollingIntervalSeconds: POLL_SECONDS,
        // One worker takes one job per poll, also when many wait. After a job, it looks again at once.
        burstWhenBatchFull: true,
      };
      await boss.work<unknown>(queue, settings, async ([job]) => {
        if (!job) return;
        const { id, retryCount } = job;
        const close = (failure: JobFailure) => boss.fail(queue, { id, retryCount }, failure);
        await runJob({ handler, job, log, close });
      });
    },

    schedule: (job, cron) => boss.schedule(job.queue, cron, null, { tz: "UTC" }),

    stop: ({ timeoutMs = STOP_TIMEOUT_MS } = {}) => boss.stop({ timeout: timeoutMs }),
  };
}
