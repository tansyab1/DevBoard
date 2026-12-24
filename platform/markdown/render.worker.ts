import { parentPort, workerData } from "node:worker_threads";
import type { RepositoryFile } from "./links";
import { render } from "./pipeline";

/** What `renderInThread` hands over. */
export interface ThreadInput {
  readonly markdown: string;
  readonly file: RepositoryFile;
}

if (!parentPort) throw new Error("This file only runs as a thread of the worker process.");
const { markdown, file } = workerData as ThreadInput;
// An error ends the thread, and `renderInThread` turns that into a code.
parentPort.postMessage(render(markdown, file));
