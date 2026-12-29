import type { PartOptions } from "../gateway";

const FIRST_RETRY_MS = 1_000;
const LONGEST_RETRY_MS = 60_000;

/**
 * Stores what happened, in order and one at a time. A write is tried again until it succeeds, because a
 * lost one would leave a pause open, or without its kind. The caller never waits, and nothing fails.
 */
export function createWrites({
  clock,
  log,
}: Pick<PartOptions, "clock" | "log">): (write: () => Promise<void>) => void {
  let last = Promise.resolve();

  async function untilStored(write: () => Promise<void>): Promise<void> {
    for (let wait = FIRST_RETRY_MS; ; wait = Math.min(wait * 2, LONGEST_RETRY_MS)) {
      try {
        return await write();
      } catch (error) {
        log.error("A pause of the sync is not stored yet", { nextTryInMs: wait }, error);
      }
      try {
        await clock.wait(wait);
      } catch (error) {
        // The worker stops. The next one ends the row that is left open (ADR-0004).
        log.error("A pause of the sync is lost", {}, error);
        return;
      }
    }
  }

  return (write) => {
    last = last.then(() => untilStored(write));
  };
}
