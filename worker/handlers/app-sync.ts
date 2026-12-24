import { JOBS } from "@/platform/jobs";
import type { MakeHandlers } from "./make-handler";

/**
 * Syncs one app. Scheduled syncs have a queue of their own, and the work is the same (ADR-0004).
 *
 * @stub T-053
 */
export const appSync: MakeHandlers = () =>
  [JOBS.appSyncScheduled, JOBS.appSync].map((job) => job.handledBy(() => Promise.resolve()));
