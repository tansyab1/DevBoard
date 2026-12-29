import { and, asc, eq, inArray, isNull, sql } from "drizzle-orm";
import {
  readInstanceState,
  writeWithLock,
  type LockedTransaction,
} from "@/platform/db/instance-lock";
import { apps, syncPauses } from "@/platform/db/schema";
import {
  FREE_ROUTE,
  GatewayError,
  type CreatePauseRecorder,
  type CreateProbe,
  type GatewayErrorCode,
  type GithubRequest,
  type RestRequest,
} from "./contract";
import { isOutageFailure } from "./failures";
import { rateLimitSchema } from "./schemas";
import { TokenError, type TokenErrorCode } from "./tokens";

/** Less than the 45 seconds of the breaker, after which a test request counts as not made. */
const ASK_LIMIT_MS = 40_000;

class ProbeLimitError extends Error {
  override readonly name = "ProbeLimitError";
  readonly code = "probe_limit";
}

const RATE_LIMIT: RestRequest = { route: FREE_ROUTE, purpose: "probe", schema: rateLimitSchema };

/** Errors without a status that come from an answer all the same. */
const ANSWERS: ReadonlySet<GatewayErrorCode | TokenErrorCode> = new Set([
  "invalid_response",
  "wrong_permissions",
  "invalid_answer",
] as const);

/**
 * Whether GitHub answered, although the request failed. A cause that concerns every app is thrown again,
 * because it says nothing about GitHub: no room in the budget, a pause that GitHub asked for, no access to
 * the installation, or no database.
 */
function isAnswer(error: unknown): boolean {
  if (isOutageFailure(error)) return false;
  if (!(error instanceof GatewayError || error instanceof TokenError)) throw error;
  if (error.status !== undefined || ANSWERS.has(error.code)) return true;
  // Only for this app: its names fit into no address.
  if (error.code === "invalid_request") return false;
  throw error;
}

/** The test requests of the breaker (R-032 rules 1 to 5 and 9). */
export const createProbe: CreateProbe = ({ database, clock, send }) => {
  async function ask(request: GithubRequest): Promise<boolean> {
    const [limit, done] = [new AbortController(), new AbortController()];
    const outOfTime = new ProbeLimitError("A test request took too long");
    clock.wait(ASK_LIMIT_MS, done.signal).then(
      () => limit.abort(outOfTime),
      // The worker stops. After an answer it does nothing any more.
      (error: unknown) => limit.abort(error),
    );
    const signals = request.signal ? [request.signal, limit.signal] : [limit.signal];
    let isSent = false;
    try {
      await send({ ...request, signal: AbortSignal.any(signals) }, () => (isSent = true));
      return true;
    } catch (error) {
      return error === outOfTime && isSent ? false : isAnswer(error);
    } finally {
      done.abort();
    }
  }

  return {
    /** In a fixed order, so that the same random numbers give the same choice. */
    apps: () =>
      database
        .select({
          appId: apps.id,
          owner: apps.ownerLogin,
          name: apps.name,
          visibility: apps.visibility,
          lastSyncedAt: apps.lastSyncedAt,
          consecutiveFailures: apps.consecutiveFailures,
        })
        .from(apps)
        .where(eq(apps.visibility, "visible"))
        .orderBy(asc(apps.id)),
    // The validator belongs to the app that failed.
    ask: (request, repository) =>
      ask({ ...request, validator: undefined, ...(repository && { repository }) }),
    askRateLimit: (signal) => ask({ ...RATE_LIMIT, signal }),
  };
};

const OUTAGES = ["outage", "outage_partial"] as const;
type Kind = (typeof syncPauses.$inferSelect)["kind"];

/** The pauses of this kind that go on. An outage has two kinds. */
const openOnes = (kind: Kind) =>
  and(
    isNull(syncPauses.endedAt),
    kind === "rate_limit" ? eq(syncPauses.kind, kind) : inArray(syncPauses.kind, OUTAGES),
  );

/**
 * `sync_pauses` for the pauses that the gateway opens. The caller repeats a write whose confirmation was
 * lost, so the second time each of them changes nothing. "Delete all data" drops a write, and that is no
 * failure. The limits of the pool end each write (`platform/db/index.ts`).
 */
export const createPauseRecorder: CreatePauseRecorder = ({ database }) => {
  async function write(work: (transaction: LockedTransaction) => Promise<unknown>): Promise<void> {
    const { dataGeneration: generation } = await readInstanceState(database);
    await writeWithLock(database, { lock: "key share", generation }, work);
  }
  return {
    started: (kind, startedAt) =>
      write(async (transaction) => {
        const open = await transaction
          .select({ id: syncPauses.id })
          .from(syncPauses)
          .where(openOnes(kind));
        if (open.length === 0) await transaction.insert(syncPauses).values({ kind, startedAt });
      }),
    becamePartial: () =>
      write((transaction) =>
        transaction.update(syncPauses).set({ kind: "outage_partial" }).where(openOnes("outage")),
      ),
    ended: (kind, endedAt) =>
      write((transaction) =>
        transaction
          .update(syncPauses)
          // The database refuses a row that ends before it starts.
          .set({
            endedAt: sql`greatest(${syncPauses.startedAt}, ${endedAt.toISOString()}::timestamptz)`,
          })
          .where(openOnes(kind)),
      ),
  };
};
