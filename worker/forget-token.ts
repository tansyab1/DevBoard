import { readInstanceState } from "@/platform/db/instance-lock";
import { GatewayError } from "@/platform/github/gateway";
import { noContentSchema } from "@/platform/github/schemas";
import type { WorkerContext } from "./context";

type Parts = Pick<WorkerContext, "database" | "gateway" | "tokens" | "log">;

/** GitHub says so when it does not know a token any more: it was revoked before, or it has ended. */
const isGone = (error: unknown): boolean =>
  error instanceof GatewayError && error.code === "unauthorized";

/**
 * For "Delete all data" (ADR-0007, step 4). The function that it gives is called by each tick with the
 * generation of the data. If that has changed, it empties the memory for tokens at once and asks GitHub to
 * revoke them, each once. It never fails, and takes at most 30 seconds: 15 for token requests that are still
 * running, and 15 for the revocations.
 *
 * What cannot be revoked now, for example during a pause, is not kept for later. Such a token can only read
 * and ends by itself within an hour.
 */
export function createTokenForgetter(context: Parts) {
  /**
   * Read now, before any job can ask for a token: the first tick must find a deletion that came before it.
   * If the read fails, the first tick forgets the tokens in any case.
   */
  let last: Promise<number | undefined> = readGeneration(context.database);

  async function revoke(token: string, signal: AbortSignal): Promise<void> {
    const { gateway, log } = context;
    try {
      await gateway.rest({
        route: "DELETE /installation/token",
        purpose: "revoke",
        credential: token,
        schema: noContentSchema,
        mayRetry: false,
        signal,
      });
    } catch (error) {
      if (isGone(error)) return;
      const message = "An installation token was not revoked, and ends by itself";
      if (error instanceof GatewayError) {
        const { code, status } = error;
        log.warn(message, { code, status });
      } else {
        log.warn(message, { code: signal.aborted ? "stopped" : "unknown" }, error);
      }
    }
  }

  return async (generation: number, signal: AbortSignal): Promise<void> => {
    const before = last;
    last = Promise.resolve(generation);
    if ((await before) === generation) return;
    const dropped = await context.tokens.drop();
    await Promise.all([...new Set(dropped)].map((token) => revoke(token, signal)));
  };
}

async function readGeneration(database: Parts["database"]): Promise<number | undefined> {
  try {
    return (await readInstanceState(database)).dataGeneration;
  } catch {
    return undefined;
  }
}
