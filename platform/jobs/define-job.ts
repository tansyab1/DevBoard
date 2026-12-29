import type { writeWithLock } from "@/platform/db/instance-lock";
import type { QueueName } from "@/platform/metrics";
import { JobPayloadError } from "./errors";
import { payloadSchema, type Field, type Fields, type Payload } from "./fields";

/** What a handler gets beside its payload. */
export interface JobContext {
  readonly jobId: string;
  /**
   * Ends the work when the deadline has passed or the worker stops. Pass it to every wait and request, and
   * check it in long loops. pg-boss cannot end a handler that ignores it.
   */
  readonly signal: AbortSignal;
  /** `writeWithLock()` that refuses or rolls back once `signal` has ended the work. */
  readonly write: typeof writeWithLock;
}

/** Throws a `JobFailure` to choose the code of a failure. Any other error becomes `internal_error`. */
type Run<P> = (payload: P, context: JobContext) => Promise<void>;

/** The parts of a job that its queue needs. */
export interface JobSettings {
  readonly queue: QueueName;
  /** `stately`: one job waits and one runs per key. `exclusive`: one in all, also while it runs. */
  readonly policy: "stately" | "exclusive";
  /** The names of the payload fields. */
  readonly fields: readonly string[];
  /** The payload field whose ID is the singleton key. Without it, the queue has one key for all jobs. */
  readonly key: string | undefined;
  readonly retryLimit: number;
  /** Between two tries. */
  readonly retryDelaySeconds: number;
  /** pg-boss closes a job that is still open then. */
  readonly expireInSeconds: number;
  /** The signal of the handler ends its work after this time. */
  readonly deadlineSeconds: number;
  /** Handlers of this queue that run at once. */
  readonly workers: number;
}

export interface JobHandler {
  readonly job: JobSettings;
  /** Checks the payload and runs. Takes what pg-boss has stored. */
  readonly run: (data: unknown, context: JobContext) => Promise<void>;
}

export interface JobDefinition<P> extends JobSettings {
  /** The payload, if it fits. Throws a `JobPayloadError` otherwise. */
  parse(data: unknown): P;
  keyOf(payload: P): string | undefined;
  /** The one way to make a handler for `Jobs.work()`. `web` queues jobs without loading a handler. */
  handledBy(run: Run<P>): JobHandler;
}

type IdFields<F extends Fields> = {
  [N in keyof F]: F[N] extends Field<string, "id"> ? N : never;
}[keyof F] &
  string;

interface JobOptions<F extends Fields> {
  readonly queue: QueueName;
  readonly policy: JobSettings["policy"];
  readonly payload: F;
  readonly key?: IdFields<F>;
  readonly retryLimit?: number;
  readonly retryDelaySeconds?: number;
  readonly expireInSeconds?: number;
  readonly deadlineSeconds?: number;
  readonly workers?: number;
}

/** pg-boss's own default. */
const EXPIRE_SECONDS = 900;
const SECONDS_BEFORE_EXPIRY = 30;

/** Defines a job of ADR-0004: what it may carry, what makes it unique, and when it ends. */
export function defineJob<const F extends Fields>(
  options: JobOptions<F>,
): JobDefinition<Payload<F>> {
  const { queue, policy, payload, key, workers = 1 } = options;
  const { retryLimit = 0, retryDelaySeconds = 0 } = options;
  const { expireInSeconds = EXPIRE_SECONDS } = options;
  const { deadlineSeconds = expireInSeconds - SECONDS_BEFORE_EXPIRY } = options;
  if (deadlineSeconds <= 0 || deadlineSeconds >= expireInSeconds) {
    throw new RangeError(`The deadline of ${queue} must come before its expiry.`);
  }
  if (key !== undefined && payload[key]?.kind !== "id") {
    throw new TypeError(`The key of ${queue} must be an ID of its payload.`);
  }
  const schema = payloadSchema(payload);
  const parse = (data: unknown): Payload<F> => {
    const result = schema.safeParse(data);
    if (!result.success) throw new JobPayloadError(queue);
    return result.data;
  };
  const retries = { retryLimit, retryDelaySeconds };
  const settings = { queue, policy, key, ...retries, expireInSeconds, deadlineSeconds, workers };
  const job: JobSettings = { ...settings, fields: Object.keys(payload) };
  return {
    ...job,
    parse,
    keyOf: (given) =>
      key === undefined ? undefined : String((given as Record<string, unknown>)[key]),
    handledBy: (run) => ({ job, run: async (data, context) => run(parse(data), context) }),
  };
}
