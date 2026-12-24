import { JOBS } from "@/platform/jobs";
import type { MakeHandler } from "./make-handler";

/**
 * Totals of finished days, then the retention clean-up (ADR-0004).
 *
 * @stub T-114
 */
export const maintenance: MakeHandler = () => JOBS.maintenance.handledBy(() => Promise.resolve());
