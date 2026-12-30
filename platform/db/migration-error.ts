import "server-only";

const SQLSTATE = /^[\dA-Z]{5}$/;

/** The code of an error of `pg`, Node or Drizzle, which wraps the first two. */
export function errorCode(error: unknown): string | undefined {
  if (!(error instanceof Error)) return undefined;
  if ("code" in error && typeof error.code === "string") return error.code;
  return errorCode(error.cause);
}

/** What went wrong, without the message, because PostgreSQL quotes values in it. */
export function describeError(error: unknown): string {
  const code = errorCode(error);
  if (code === undefined) return error instanceof Error ? error.name : "unknown error";
  return SQLSTATE.test(code) ? `SQLSTATE ${code}` : code;
}

/** Names the migration and the reason. Has no `cause`, so that printing it shows no statement or value. */
export class MigrationError extends Error {
  override readonly name = "MigrationError";

  constructor(
    readonly migration: string,
    reason: string,
  ) {
    super(`Migration ${migration} ${reason}`);
  }
}
