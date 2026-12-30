import { SYNC_ERROR_CODES } from "@/platform/db/schema";

/** The fixed list of codes, which `apps.last_error_code` uses too. */
export type JobErrorCode = (typeof SYNC_ERROR_CODES)[number];

/** pg-boss stores a stack if there is one, and it holds paths of the code. */
export function withoutStack(error: Error): void {
  Object.defineProperty(error, "stack", { value: undefined, enumerable: false });
}

/**
 * All that pg-boss may store of a failed job: a code and the ID of the job. A handler throws one to
 * choose the code; every other error becomes `internal_error`.
 */
export class JobFailure extends Error {
  override readonly name = "JobFailure";
  readonly code: JobErrorCode;

  constructor(
    code: JobErrorCode,
    readonly id?: string,
  ) {
    const listed = SYNC_ERROR_CODES.includes(code) ? code : "internal_error";
    super(listed);
    this.code = listed;
    withoutStack(this);
  }
}

/** The payload does not fit the job. Does not say how, because a value could be a name. */
export class JobPayloadError extends TypeError {
  override readonly name = "JobPayloadError";

  constructor(queue: string) {
    super(`The payload does not fit a job of ${queue}.`);
  }
}

/** The transaction must roll back, because its request would be lost. The caller may try again. */
export class JobNotQueuedError extends Error {
  override readonly name = "JobNotQueuedError";

  constructor(queue: string) {
    super(`No job of ${queue} was queued, because others started and queued at the same moment.`);
  }
}
