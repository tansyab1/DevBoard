import { text } from "node:stream/consumers";
import { Worker } from "node:worker_threads";
import type { RepositoryFile } from "./links";
import { render } from "./pipeline";

/** What `renderInThread` writes to the input of this process, as JSON. */
export interface ChildInput {
  readonly markdown: string;
  readonly file: RepositoryFile;
}

/**
 * Ends this process when its parent is gone, however that ended: the system then closes the pipe 3.
 * A thread watches it, because the parse never yields and nobody else would end it any more.
 */
const END_WITH_PARENT = `
  const { Socket } = require("node:net");
  new Socket({ fd: 3 })
    .on("error", () => {})
    .on("close", () => process.kill(process.pid, "SIGKILL"))
    .resume();
`;
new Worker(END_WITH_PARENT, { eval: true, execArgv: [] }).unref();

// An error ends this process, and `renderInThread` turns that into a code.
const { markdown, file } = JSON.parse(await text(process.stdin)) as ChildInput;
process.stdout.write(JSON.stringify(render(markdown, file)));
