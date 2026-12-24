import type { StartPart } from "./context";

/**
 * Called once, after the old jobs are closed and before this worker takes a job. It is stopped after the
 * last job has ended. Its `Stop` must not wait without a limit.
 *
 * @stub T-158
 */
export const startHeartbeat: StartPart = () => Promise.resolve(() => {});
