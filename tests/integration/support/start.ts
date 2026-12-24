import { setTimeout as sleep } from "node:timers/promises";

/** Both are below the `hookTimeout` of vitest.config.ts, so that these messages appear and not its own. */
const START_LIMIT_MS = 100_000;
const CLEAN_UP_LIMIT_MS = 110_000;
const RETRY_MS = 500;

/** A `PostgresContainer`, as far as this file needs it. */
export interface Startable<T> {
  readonly label: string;
  /** What is happening, for example "creating the container". */
  readonly step: string;
  start(): Promise<T>;
  remove(): Promise<void>;
}

export interface ContainerStart<T> {
  /** Fails when the start fails, or takes too long. */
  readonly ready: Promise<T>;
  /** Removes the container in any state, also one that Docker is still creating. */
  readonly cleanUp: (limitMs?: number) => Promise<void>;
}

/**
 * Starts a container with a limit. Docker alone can need minutes on a busy machine: a plain
 * `docker create` took 111 s there. The request cannot be taken back, so whoever stops waiting must
 * call `cleanUp()`: AutoRemove does not apply to a container that was created and never started.
 */
export function startWithin<T>(
  container: Startable<T>,
  limitMs = START_LIMIT_MS,
): ContainerStart<T> {
  const started = container.start();
  let isSettled = false;
  const settled = started.then(
    () => void (isSettled = true),
    () => void (isSettled = true),
  );

  async function removeAll(signal: AbortSignal): Promise<void> {
    while (!isSettled && !signal.aborted) {
      await container.remove();
      await Promise.race([settled, sleep(RETRY_MS)]);
    }
    await container.remove();
  }

  return {
    ready: withLimit(
      started,
      limitMs,
      () =>
        `Docker was slow: after ${limitMs / 1_000} s it was still ${container.step}. ` +
        "Run the tests again when the machine has less to do.",
    ),
    async cleanUp(cleanUpLimitMs = CLEAN_UP_LIMIT_MS) {
      const giveUp = new AbortController();
      try {
        await withLimit(
          removeAll(giveUp.signal),
          cleanUpLimitMs,
          () =>
            `Docker was slow: a test container may be left. Look with ` +
            `"docker ps -a --filter label=${container.label}" and remove it.`,
        );
      } finally {
        giveUp.abort();
      }
    },
  };
}

async function withLimit<T>(work: Promise<T>, limitMs: number, message: () => string): Promise<T> {
  let timer: NodeJS.Timeout | undefined;
  const late = new Promise<never>((_, reject) => {
    timer = setTimeout(() => reject(new Error(message())), limitMs);
  });
  try {
    return await Promise.race([work, late]);
  } finally {
    clearTimeout(timer);
  }
}
