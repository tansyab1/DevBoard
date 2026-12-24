import type { ConstructorOptions } from "pg-boss";
import type { Pool } from "pg";
import { errorCode } from "@/platform/db/migration-error";
import type { Logger } from "@/platform/logging";
import { withoutStack } from "./errors";

/** pg-boss does not export the name of this type. */
type BossDatabase = NonNullable<ConstructorOptions["db"]>;
type Query = BossDatabase["executeSql"];

/** SQLSTATE or a code of Node.js. */
const CODE = /^(?:[\dA-Z]{5}|E[A-Z_]{3,30})$/;
/** node-postgres reports a lost connection without a code. */
const CONNECTION_LOST = /connection terminated|not queryable/i;

/** All that pg-boss sees of a database error, because it stores the error if it cannot end a job. */
export class JobDatabaseError extends Error {
  override readonly name = "JobDatabaseError";

  constructor(readonly code: string) {
    super(`database error ${code}`);
    withoutStack(this);
  }
}

function codeOf(error: unknown): string {
  const code = errorCode(error);
  if (code !== undefined && CODE.test(code)) return code;
  // pg-boss tries again after a lost connection, and knows it by this code.
  const isLost = error instanceof Error && CONNECTION_LOST.test(error.message);
  return isLost ? "CONNECTION_CLOSED" : "UNKNOWN";
}

/** Database access for pg-boss that keeps the error for the log and passes on only its code. */
export function codesOnly(query: Query, log: Logger): BossDatabase {
  return {
    async executeSql(text, values) {
      try {
        return await query(text, values);
      } catch (error) {
        const code = codeOf(error);
        log.error("a statement of pg-boss failed", { code }, error);
        throw new JobDatabaseError(code);
      }
    },
  };
}

/**
 * The only place where pg-boss reaches the database by itself: it changes the state of its own rows, which
 * needs no lock (plan.md section 4.2). New jobs of ours go through the transaction of `Jobs.send()`.
 */
export const bossDatabase = (pool: Pool, log: Logger): BossDatabase =>
  codesOnly((text, values) => pool.query(text, values), log);
