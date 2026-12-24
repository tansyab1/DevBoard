import { setTimeout as sleep } from "node:timers/promises";

/**
 * For the hooks and tests that start or remove a container. On a machine with a load of 100 to 200,
 * `docker create` alone took up to 166 s; the start after it took 4 s, and a new database 0.05 s.
 */
export const CONTAINER_HOOK_MS = 300_000;
/** Below the limit of the hook, so that the messages of this file appear and not the one of Vitest. */
const LIMIT_MS = CONTAINER_HOOK_MS - 20_000;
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
 * Starts a container with a limit. The request to Docker cannot be taken back, so whoever stops waiting
 * must call `cleanUp()`: AutoRemove does not apply to a container that was created and never started.
 */
export function startWithin<T>(container: Startable<T>, limitMs = LIMIT_MS): ContainerStart<T> {
  const started = container.start();
  let isSettled = false;
  const settled = started.then(
    () => void (isSettled = true),
    () => void (isSettled = true),
  );

  /** Goes on after the limit of `cleanUp()`, for as long as the process lives. */
  async function removeUntilSettled(): Promise<void> {
    while (!isSettled) {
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
    cleanUp: (cleanUpLimitMs = LIMIT_MS) =>
      withLimit(
        removeUntilSettled(),
        cleanUpLimitMs,
        () =>
          `Docker was slow: a test container may be left. Look with ` +
          `"docker ps -a --filter label=${container.label}" and remove it.`,
      ),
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
