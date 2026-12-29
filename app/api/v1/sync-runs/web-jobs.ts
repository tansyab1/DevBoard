import "server-only";
import type { Database } from "@/platform/db";
import { startJobs, type Jobs } from "@/platform/jobs";

type Pool = Database["$client"];

const started = new WeakMap<Pool, Promise<Jobs>>();

/**
 * pg-boss in `web`, once for the pool. It starts at the first call, and after a failure at the next one.
 *
 * Call it before the transaction that queues a job: the start needs connections of its own, and with one more
 * for each transaction, enough requests at once would block the pool. Afterwards pg-boss knows every queue,
 * and `send()` uses only the connection of the transaction.
 */
export function webJobs({ $client: pool }: Database): Promise<Jobs> {
  const running = started.get(pool);
  if (running) return running;
  const starting = start(pool).catch((error: unknown) => {
    started.delete(pool);
    throw error;
  });
  started.set(pool, starting);
  return starting;
}

async function start(pool: Pool): Promise<Jobs> {
  const jobs = await startJobs({ pool, process: "web" });
  try {
    // The worker may not have made them yet, or still be the one of the last version.
    await jobs.prepareQueues();
    return jobs;
  } catch (error) {
    // Otherwise its timers would go on beside those of the next start.
    await jobs.stop();
    throw error;
  }
}
