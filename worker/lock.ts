import { sql } from "drizzle-orm";
import { drizzle } from "drizzle-orm/node-postgres";
import { Client, type ClientConfig } from "pg";
import type { Logger } from "@/platform/logging";
import type { Clock } from "./context";

/*
 * Only one worker works at a time (ADR-0004). It holds a session lock of PostgreSQL on a connection of its
 * own, for its whole life. PostgreSQL frees the lock when that connection ends, and the next worker starts
 * its work TAKEOVER_WAIT_MS after it got the lock. A worker that has lost the connection must be gone by then.
 */

/** Of the whole database. Another key would let two versions of DevBoard work at the same time. */
const LOCK_KEY = 7_305_418_227;
const RETRY_MS = 2_000;
const CHECK_MS = 5_000;
const ANSWER_LIMIT_MS = 5_000;
/** More than CHECK_MS and ANSWER_LIMIT_MS together, which is how long a loss can stay unseen. */
export const TAKEOVER_WAIT_MS = 15_000;

/**
 * PostgreSQL asks a host that says nothing after 10 seconds, 3 times, and frees its lock after 25. It does not
 * ask while an answer of its own is unconfirmed, so the last setting ends that wait after 25 seconds too. A
 * slow host confirms what it gets, and is not cut off.
 */
const VANISHED_HOST = [
  "-c tcp_keepalives_idle=10 -c tcp_keepalives_interval=5 -c tcp_keepalives_count=3",
  "-c tcp_user_timeout=25000",
].join(" ");

export const lockSession = (connection: ClientConfig): ClientConfig => ({
  ...connection,
  connectionTimeoutMillis: ANSWER_LIMIT_MS,
  options: VANISHED_HOST,
});

interface LockOptions {
  /** Straight to PostgreSQL. A pooler in transaction mode would lose the lock. */
  readonly connection: ClientConfig;
  readonly clock: Clock;
  readonly log: Logger;
  /** Must end the process at once, without waiting for its jobs. Called at most once. */
  readonly onLost: () => void;
}

export interface WorkerLock {
  /** Stands by until the lock is free. Rejects when PostgreSQL does not answer, or with the signal. */
  acquire(signal: AbortSignal): Promise<void>;
  /** Ends the connection, which frees the lock. */
  release(): Promise<void>;
}

/** Opens the connection. Rejects when that takes longer than 5 seconds. */
export async function connectLock({
  connection,
  clock,
  log,
  onLost,
}: LockOptions): Promise<WorkerLock> {
  const client = new Client(lockSession(connection));
  const over = new AbortController();
  const lose = (error: unknown) => {
    if (over.signal.aborted) return;
    over.abort();
    log.fatal("the connection of the worker lock was lost", {}, error);
    onLost();
  };
  client.on("error", lose);
  await client.connect();
  const db = drizzle(client);

  async function isFree(): Promise<boolean> {
    const { rows } = await answered(
      db.execute(sql`SELECT pg_try_advisory_lock(${LOCK_KEY}::bigint) AS held`),
      clock,
    );
    return rows[0]?.held === true;
  }

  /** Finds a connection that is silent. One that ends is reported by its own event, without this check. */
  async function watch(): Promise<void> {
    try {
      for (;;) {
        await clock.wait(CHECK_MS, over.signal);
        await answered(db.execute(sql`SELECT 1`), clock);
      }
    } catch (error) {
      lose(error);
    }
  }

  return {
    async acquire(signal) {
      let isStandby = false;
      while (!(await isFree())) {
        if (!isStandby) log.info("the worker stands by, because another one holds the lock");
        isStandby = true;
        await clock.wait(RETRY_MS, signal);
      }
      void watch();
    },
    async release() {
      over.abort();
      await client.end();
    },
  };
}

async function answered<T>(work: Promise<T>, clock: Clock): Promise<T> {
  const done = new AbortController();
  const limit = clock.wait(ANSWER_LIMIT_MS, done.signal).then(() => {
    throw new Error("PostgreSQL did not answer on the lock connection.");
  });
  try {
    return await Promise.race([work, limit]);
  } finally {
    done.abort();
  }
}
