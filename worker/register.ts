import type { StartPart } from "./context";

/**
 * Called once, when every queue exists and the heartbeat runs. The caller stops pg-boss itself.
 *
 * @stub T-040
 */
export const registerQueues: StartPart = () => Promise.resolve(() => {});
