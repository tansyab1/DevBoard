import { JOBS } from "@/platform/jobs";
import type { MakeHandler } from "./make-handler";

/**
 * One row per visible app and day (ADR-0004).
 *
 * @stub T-088
 */
export const dailySnapshot: MakeHandler = () =>
  JOBS.dailySnapshot.handledBy(() => Promise.resolve());
