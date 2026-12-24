import type { StartPart } from "./context";

/**
 * Called once, after the queues are registered.
 *
 * @stub T-119
 */
export const startMetrics: StartPart = () => Promise.resolve(() => {});
