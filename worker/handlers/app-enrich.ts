import { JOBS } from "@/platform/jobs";
import type { MakeHandler } from "./make-handler";

/**
 * Contributors, closed items and package versions of one app (ADR-0004).
 *
 * @stub T-088
 */
export const appEnrich: MakeHandler = () => JOBS.appEnrich.handledBy(() => Promise.resolve());
