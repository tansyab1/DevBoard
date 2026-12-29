import { sql } from "drizzle-orm";
import { fromDrizzle, type PgBoss } from "pg-boss";
import { assertInstanceLock, type LockedTransaction } from "@/platform/db/instance-lock";
import type { JobDefinition } from "./define-job";
import { JobNotQueuedError } from "./errors";
import { PRIORITIES, type JobPriority } from "./queues";

/**
 * `joined`: a job of this key already waits and serves this request too, with its own payload. `running`:
 * the job of an exclusive queue runs, so there is no new one.
 */
export type SendResult = "queued" | "joined" | "running";

export interface SendOptions {
  readonly priority?: JobPriority | undefined;
}

const MAX_ATTEMPTS = 3;

/** Queues a job in this transaction. Queue several in the order of their app ID (plan.md section 4.2). */
export async function sendJob<P>(
  boss: PgBoss,
  transaction: LockedTransaction,
  job: JobDefinition<P>,
  payload: P,
  { priority }: SendOptions = {},
): Promise<SendResult> {
  assertInstanceLock(transaction);
  const data = job.parse(payload) as object | null;
  const singletonKey = job.keyOf(payload);
  const rank = priority === undefined ? 0 : PRIORITIES[priority];
  const options = {
    priority: rank,
    ...(singletonKey !== undefined && { singletonKey }),
    // Without it, pg-boss uses its own connection, and the job survives a rollback.
    db: fromDrizzle(transaction, sql),
  };
  for (let attempt = 1; attempt <= MAX_ATTEMPTS; attempt += 1) {
    const id = await boss.send(job.queue, data, options);
    if (id !== null) {
      await stampNow(transaction, job.queue, id);
      return "queued";
    }
    if (await joinWaiting(transaction, job.queue, singletonKey, rank)) return "joined";
    // The waiting job has started meanwhile, so it may not see our data. Now there is room for the next.
  }
  if (job.policy === "exclusive") return "running";
  throw new JobNotQueuedError(job.queue);
}

/**
 * pg-boss starts jobs of one priority in the order of `created_on`, and gives all jobs of a transaction the time
 * at which that began. Without a time of its own for each, the order of the caller would be left to chance.
 */
async function stampNow(transaction: LockedTransaction, queue: string, id: string): Promise<void> {
  await transaction.execute(sql`
    update pgboss.job set created_on = clock_timestamp()
    where name = ${queue} and id = ${id}::uuid`);
}

/**
 * Raises the priority of the job that waits, if ours is higher. The update is needed in every case: it
 * locks the row, so that no worker starts the job before our transaction is complete. One statement does
 * both, so that two requests cannot lower the priority again. pg-boss's `update()` can, and needs a key.
 */
async function joinWaiting(
  transaction: LockedTransaction,
  queue: string,
  key = "",
  rank: number,
): Promise<boolean> {
  const { rowCount } = await transaction.execute(sql`
    update pgboss.job set priority = greatest(priority, ${rank}::integer)
    where name = ${queue} and coalesce(singleton_key, '') = ${key} and state < 'active'`);
  return rowCount !== null && rowCount > 0;
}
