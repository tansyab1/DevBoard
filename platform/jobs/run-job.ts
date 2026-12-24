import type { Job } from "pg-boss";
import { writeWithLock } from "@/platform/db/instance-lock";
import type { Logger } from "@/platform/logging";
import type { JobHandler } from "./define-job";
import { JobFailure } from "./errors";

const SECOND_MS = 1_000;

interface Execution {
  readonly handler: JobHandler;
  readonly job: Pick<Job<unknown>, "id" | "data" | "signal">;
  readonly log: Logger;
  /** Ends the entry of a job whose handler goes on. */
  readonly close: (failure: JobFailure) => Promise<unknown>;
}

/** Runs a handler until its deadline. Every error goes to the log, and only a `JobFailure` leaves. */
export async function runJob({ handler, job, log, close }: Execution): Promise<void> {
  const { queue, deadlineSeconds, expireInSeconds } = handler.job;
  const deadline = new AbortController();
  const signal = AbortSignal.any([job.signal, deadline.signal]);
  const context = { jobId: job.id, signal, write: writeUntil(signal) };
  const fields = { queue, jobId: job.id };

  const closeIgnored = async () => {
    log.error("a job ignored its signal, so its entry is closed while it still runs", fields);
    try {
      await close(new JobFailure("timeout", job.id));
    } catch (error) {
      // pg-boss ends the entry itself when it expires.
      log.error("the entry of a job could not be closed", fields, error);
    }
  };
  // Half of the time between deadline and expiry. In a sync queue that is 15 seconds, and a transaction
  // may last 10, so a write that has passed its last check is complete before the next job can start.
  const closeSeconds = (deadlineSeconds + expireInSeconds) / 2;
  const timers = [
    setTimeout(() => deadline.abort(new JobFailure("timeout")), deadlineSeconds * SECOND_MS),
    setTimeout(() => void closeIgnored(), closeSeconds * SECOND_MS),
  ];

  try {
    await handler.run(job.data, context);
    // It may have returned early because of the signal.
    deadline.signal.throwIfAborted();
  } catch (error) {
    const code = codeOf(error, { isLate: deadline.signal.aborted, isStopped: job.signal.aborted });
    log.error("a job failed", { ...fields, code }, error);
    throw new JobFailure(code, job.id);
  } finally {
    timers.forEach(clearTimeout);
  }
}

function codeOf(
  error: unknown,
  state: { isLate: boolean; isStopped: boolean },
): JobFailure["code"] {
  if (state.isLate) return "timeout";
  if (error instanceof JobFailure) return error.code;
  return state.isStopped ? "worker_stopped" : "internal_error";
}

/** Checks before the wait for the lock, after it, and before the commit. */
const writeUntil =
  (signal: AbortSignal): typeof writeWithLock =>
  async (db, options, write) => {
    signal.throwIfAborted();
    return writeWithLock(db, options, async (transaction, state) => {
      signal.throwIfAborted();
      const value = await write(transaction, state);
      signal.throwIfAborted();
      return value;
    });
  };
