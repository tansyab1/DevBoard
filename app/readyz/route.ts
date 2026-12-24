import { drizzle } from "drizzle-orm/node-postgres";
import { defineRoute } from "@/app/api/_route/define-route";
import { getWebDatabase, isSchemaCurrent } from "@/platform/db";

/** Shorter than the limits of the pool (5 s), so that a probe gets an answer before it gives up. */
const TIMEOUT_MS = 2_000;

class TimeoutError extends Error {
  override readonly name = "TimeoutError";
}

class MigrationsMissingError extends Error {
  override readonly name = "MigrationsMissingError";
}

/**
 * Readiness: the database answers and every migration has run. GitHub and `worker` do not count, because
 * cached pages work without them (NR-015). The answer says only yes or no; the reason is in the log.
 */
export const GET = defineRoute({
  route: "/readyz",
  access: "public",
  successLogLevel: "debug",
  failureResponse: () => Response.json({ status: "unavailable" }, { status: 503 }),
  handler: async () => {
    if (!(await withTimeout(sharedCheck()))) throw new MigrationsMissingError();
    return Response.json({ status: "ok" });
  },
});

let running: Promise<boolean> | undefined;

/** Probes that come during a check wait for its result, so together they hold one connection at most. */
function sharedCheck(): Promise<boolean> {
  running ??= checkSchema().finally(() => {
    running = undefined;
  });
  return running;
}

/**
 * The pool gives a silent connection up only after the longest transaction. This check has its own limit,
 * so it takes a connection itself and closes it when the limit is over.
 */
async function checkSchema(): Promise<boolean> {
  const { $client: pool } = getWebDatabase();
  const client = await pool.connect();
  try {
    const database = Object.assign(drizzle(client), { $client: pool });
    const isCurrent = await withTimeout(isSchemaCurrent(database));
    client.release();
    return isCurrent;
  } catch (error) {
    client.release(true);
    throw error;
  }
}

async function withTimeout<T>(work: Promise<T>): Promise<T> {
  let timer: NodeJS.Timeout | undefined;
  const limit = new Promise<never>((_resolve, reject) => {
    timer = setTimeout(() => reject(new TimeoutError()), TIMEOUT_MS);
  });
  try {
    return await Promise.race([work, limit]);
  } finally {
    clearTimeout(timer);
  }
}
