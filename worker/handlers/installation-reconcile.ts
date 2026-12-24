import { JOBS } from "@/platform/jobs";
import type { MakeHandler } from "./make-handler";

/**
 * Compares the granted repositories with the apps (ADR-0004).
 *
 * @stub T-058
 */
export const installationReconcile: MakeHandler = () =>
  JOBS.installationReconcile.handledBy(() => Promise.resolve());
