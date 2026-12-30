import { text } from "node:stream/consumers";
import { Worker } from "node:worker_threads";
import type { RepositoryFile } from "./links";
import { render } from "./pipeline";
import { PERMISSION } from "./thread";

/** What `renderInProcess` writes to the input of this process, as JSON. */
export interface ChildInput {
  readonly markdown: string;
  readonly file: RepositoryFile;
}

/**
 * Ends this process when its parent is gone, however that ended: the system then closes the pipe 3.
 * A thread watches it, because the parse never yields.
 *
 * Only in development. The permission model refuses threads, and with leave for them it would protect
 * nothing, because it does not hold inside them. The built child ends with the worker's container, or
 * at the bound for its processor time.
 */
const END_WITH_PARENT = `
  const { Socket } = require("node:net");
  new Socket({ fd: 3 })
    .on("error", () => {})
    .on("close", () => process.kill(process.pid, "SIGKILL"))
    .resume();
`;
if (!process.execArgv.includes(PERMISSION)) {
  new Worker(END_WITH_PARENT, { eval: true, execArgv: [] }).unref();
}

// An error ends this process, and `renderInProcess` turns that into a code.
const { markdown, file } = JSON.parse(await text(process.stdin)) as ChildInput;
process.stdout.write(JSON.stringify(render(markdown, file)));
