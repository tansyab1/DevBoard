import { JOBS } from "@/platform/jobs";
import type { MakeHandler } from "./make-handler";

/**
 * The star history of one app (ADR-0004).
 *
 * @stub T-089
 */
export const starBackfill: MakeHandler = () => JOBS.starBackfill.handledBy(() => Promise.resolve());
