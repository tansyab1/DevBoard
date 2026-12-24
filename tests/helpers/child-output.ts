import type { ChildProcess } from "node:child_process";
import { once } from "node:events";

/**
 * Collects what a process prints on both streams. `until()` waits for a part of it without a limit of
 * its own, so that a loaded machine only makes a test slower: the limit is the one of the test.
 */
export function watchOutput(child: ChildProcess) {
  const chunks: string[] = [];
  const output = () => chunks.join("");
  const collect = (chunk: Buffer) => void chunks.push(chunk.toString());
  child.stdout?.on("data", collect);
  child.stderr?.on("data", collect);

  let hasEnded = false;
  const exited = once(child, "exit").then(([code]) => code as number | null);
  // "close" comes after the last output, "exit" may come before it.
  child.once("close", () => (hasEnded = true));

  /**
   * The first truthy result of `find`, which gets the whole output again after each new part. Fails at
   * once, with the output, when the process ends without it.
   */
  function until<T>(find: (output: string) => T): Promise<NonNullable<T>> {
    return new Promise((resolve, reject) => {
      const check = () => {
        const found = find(output());
        if (found) stop(() => resolve(found));
        else if (hasEnded) {
          const end = child.exitCode ?? child.signalCode;
          stop(() => reject(new Error(`The process ended with ${end} and printed: ${output()}`)));
        }
      };
      const guarded = () => {
        try {
          check();
        } catch (cause) {
          stop(() => reject(new Error("until() could not read the output", { cause })));
        }
      };
      const stop = (settle: () => void) => {
        child.stdout?.off("data", guarded);
        child.stderr?.off("data", guarded);
        child.off("close", guarded);
        settle();
      };
      child.stdout?.on("data", guarded);
      child.stderr?.on("data", guarded);
      child.on("close", guarded);
      guarded();
    });
  }

  return { exited, output, until };
}
