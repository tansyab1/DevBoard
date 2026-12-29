import { createReconcile } from "@/features/onboarding/application/reconcile";
import { deleteAppData, deleteUnusedPeople } from "@/features/portfolio/application";
import { JOBS } from "@/platform/jobs";
import type { MakeHandler } from "./make-handler";

/** Compares the granted repositories with the apps (ADR-0004). */
export const installationReconcile: MakeHandler = (context) =>
  JOBS.installationReconcile.handledBy((_payload, { signal, write }) => {
    const { database, gateway, config, appKey, log, clock } = context;
    const reconcile = createReconcile({
      ...{ database, gateway, config, appKey, log, now: Date.now, wait: clock.wait },
      ...{ deleteAppData, deleteUnusedPeople },
    });
    return reconcile({ signal, write });
  });
