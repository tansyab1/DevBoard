import { importLaterGrants } from "@/features/onboarding/application/import";
import { createReconcile } from "@/features/onboarding/application/reconcile";
import { deleteAppData, deleteUnusedPeople } from "@/features/portfolio/application";
import { slotOfApp } from "@/features/sync/domain/slots";
import { JOBS } from "@/platform/jobs";
import type { MakeHandler } from "./make-handler";

/** Compares the granted repositories with the apps, and imports the ones that were granted later (ADR-0004). */
export const installationReconcile: MakeHandler = (context) =>
  JOBS.installationReconcile.handledBy(async (_payload, { signal, write }) => {
    const { database, gateway, config, appKey, log, clock } = context;
    const reconcile = createReconcile({
      ...{ database, gateway, config, appKey, log, now: Date.now, wait: clock.wait },
      ...{ deleteAppData, deleteUnusedPeople },
    });
    await reconcile({ signal, write });
    await importLaterGrants({ database, write, slotOfApp });
  });
