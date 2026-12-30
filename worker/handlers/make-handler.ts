import type { JobHandler } from "@/platform/jobs";
import type { WorkerContext } from "../context";

/** Each file of this folder makes the handler of its queue once, when the worker starts. */
export type MakeHandler = (context: WorkerContext) => JobHandler;
/** For work that more than one queue does. */
export type MakeHandlers = (context: WorkerContext) => readonly JobHandler[];
