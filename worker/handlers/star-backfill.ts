import { storeOfApp } from "@/features/trends/application/contributors";
import {
  backfillPage,
  completeBackfill,
  failBackfill,
  readStarWork,
} from "@/features/trends/infrastructure/stars";
import { GatewayError, type GatewayErrorCode, type GithubGateway } from "@/platform/github/gateway";
import { TokenError } from "@/platform/github/tokens";
import { JobFailure, JOBS, type JobErrorCode } from "@/platform/jobs";
import type { Clock } from "../context";
import type { MakeHandler } from "./make-handler";

/** Before the deadline of the job (14.5 minutes), so that there is time to hand on. */
const TURN_MS = 12 * 60_000;
const SHORTEST_WAIT_MS = 1_000;
/** Also how long it waits if nobody knows for how long. */
const LONGEST_WAIT_MS = 60_000;

/**
 * The star history of one app (ADR-0005). Each page is stored with the place to go on from, so whatever ends the
 * job, the next one goes on there. A job that has worked for long queues the next one and lets other apps go first.
 *
 * A job that is killed is not queued again: the daily full pass does that, as for one that failed.
 */
export const starBackfill: MakeHandler = (worker) =>
  JOBS.starBackfill.handledBy(async ({ appId }, { signal, write }) => {
    const { database, gateway, jobs, clock, log } = worker;
    const turn = AbortSignal.timeout(TURN_MS);
    const both = AbortSignal.any([signal, turn]);
    const context = { database, write, signal: both, gateway: patient(gateway, clock, both) };
    try {
      for (;;) {
        both.throwIfAborted();
        // Read again for each page: a hidden or purged app gets no further request, and a new name is used.
        const work = await readStarWork(database, appId);
        if (!work) return;
        if (!work.isComplete) {
          const { isStored, isLast } = await backfillPage(context, work);
          if (!isStored || !isLast) continue;
        }
        if (await completeBackfill(context, work)) return;
      }
    } catch (error) {
      signal.throwIfAborted();
      // The pages before have changed it, or the app is gone.
      const work = await readStarWork(database, appId);
      if (turn.aborted) {
        // A repeated check has nothing to go on from, and comes again tomorrow.
        if (!work || work.isComplete) return;
        await storeOfApp(context, work, async (transaction) => {
          await jobs.send(transaction, JOBS.starBackfill, { appId });
        });
        return;
      }
      const failure = failureOf(error);
      if (!failure) throw error;
      log.error("a star backfill failed", { appId, code: failure.errorCode }, error);
      if (work && !isExcess(error)) await failBackfill(context, work, failure);
      throw new JobFailure(failure.errorCode);
    }
  });

/** What says nothing about the repository, and ends by itself. */
const PAUSES: ReadonlySet<GatewayErrorCode> = new Set<GatewayErrorCode>([
  "no_budget",
  "rate_limited",
  "github_unavailable",
  "not_tested",
]);

/** The gateway, but a request that finds no room waits until there is some, or until the signal ends it. */
function patient(gateway: GithubGateway, clock: Clock, signal: AbortSignal): GithubGateway {
  const ask = async <T>(send: () => Promise<T>): Promise<T> => {
    for (;;) {
      try {
        return await send();
      } catch (error) {
        if (!(error instanceof GatewayError) || !PAUSES.has(error.code)) throw error;
        await clock.wait(waitFor(error), signal);
        signal.throwIfAborted();
      }
    }
  };
  return {
    rest: ((request: Parameters<GithubGateway["rest"]>[0]) =>
      ask(() => gateway.rest(request))) as GithubGateway["rest"],
    graphql: (request) => ask(() => gateway.graphql(request)),
  };
}

const waitFor = ({ expectedAt }: GatewayError): number =>
  expectedAt === undefined
    ? LONGEST_WAIT_MS
    : Math.min(LONGEST_WAIT_MS, Math.max(SHORTEST_WAIT_MS, expectedAt.getTime() - Date.now()));

/** Nobody has said anything about the stars. Any other code means that the answer itself is wrong. */
const UNANSWERED: Partial<Record<GatewayErrorCode, JobErrorCode>> = {
  network: "connection_error",
  timeout: "timeout",
  server_error: "github_unavailable",
  unauthorized: "connection_error",
  token_refused: "connection_error",
  graphql_errors: "github_error",
  invalid_request: "internal_error",
};

const isExcess = (error: unknown): boolean =>
  error instanceof TokenError && error.code === "excess_permissions";

/** `undefined`: DevBoard itself failed. */
function failureOf(
  error: unknown,
): { readonly errorCode: JobErrorCode; readonly isWrong: boolean } | undefined {
  if (error instanceof TokenError) return { errorCode: "connection_error", isWrong: false };
  if (!(error instanceof GatewayError)) return undefined;
  const errorCode = UNANSWERED[error.code];
  if (errorCode) return { errorCode, isWrong: false };
  const isInvalid = error.code === "invalid_response";
  return { errorCode: isInvalid ? "invalid_response" : "github_error", isWrong: true };
}
