import { JOBS } from "@/platform/jobs";
import type { MakeHandler } from "./make-handler";

/**
 * Queues the apps that are due (ADR-0004). At the end of each tick that did its work it must call
 * `ticks.finished()`, also while the instance is unconfigured: without it, `/healthz` fails.
 *
 * @stub T-047
 */
export const tick: MakeHandler = ({ ticks }) =>
  JOBS.scheduleTick.handledBy(() => {
    ticks.finished();
    return Promise.resolve();
  });
