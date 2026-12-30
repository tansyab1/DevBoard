import { refreshFirstTime } from "@/features/inbox/application/first-time";
import { refreshPackageVersions } from "@/features/packages/application";
import { createRegistryClient } from "@/features/packages/infrastructure/registry";
import { refreshClosedItems } from "@/features/trends/application/closed-items";
import {
  readEnrichTarget,
  refreshContributors,
  requestOf,
  storeOfApp,
  type EnrichTarget,
} from "@/features/trends/application/contributors";
import { GatewayError } from "@/platform/github/gateway";
import { TokenError } from "@/platform/github/tokens";
import { createOutboundFetch } from "@/platform/http/outbound";
import { JobFailure, JOBS, type JobErrorCode } from "@/platform/jobs";
import type { MakeHandler } from "./make-handler";

/**
 * Contributors, closed items, first-time check and package versions of one app (ADR-0004). The check comes
 * after the closed items, because an earlier item that is stored saves it a request. A part that fails does not
 * stop the others, but it fails the job at the end. The sync that asked for the job has ended long before.
 *
 * A failed job is not tried again, also when there was no budget (ADR-0004). What is missing comes with the next
 * sync that finds a change. For an app without changes that is the daily full pass, which reads without validators
 * and so counts as changed. The first-time check needs it too: it looks up a limited number of authors in a job.
 * This depends on what such a pass asks for, which open question 16a may change (T-150).
 *
 * Known limit, open question 25: a large import can use up the share of this job for the hour. In a model with
 * `shares.ts` and 4 files per repository, 57 of 100 apps then have no contributors for about a day, and none of 50.
 */
export const appEnrich: MakeHandler = (worker) =>
  JOBS.appEnrich.handledBy(async ({ appId }, { signal, write }) => {
    const { database, gateway, config, log } = worker;
    const context = { database, gateway, signal, write };
    const steps = {
      contributors: (target: EnrichTarget) => refreshContributors(context, target),
      closed_items: (target: EnrichTarget) => refreshClosedItems(context, target),
      first_time: (target: EnrichTarget) =>
        refreshFirstTime({
          ...{ database, gateway, appId },
          request: requestOf(target, context),
          store: (store) => storeOfApp(context, target, store),
        }),
      package_versions: (target: EnrichTarget) =>
        refreshPackageVersions({
          ...{ database, gateway, appId },
          // A client of its own with a fixed list of hosts, which knows no token of GitHub (ADR-0006).
          ask: (item, options) =>
            createRegistryClient({ config, log, fetch: createOutboundFetch(config) })(
              item,
              options,
            ),
          request: requestOf(target, context),
          store: (store) => storeOfApp(context, target, store),
        }),
    };
    const failed: JobErrorCode[] = [];
    for (const [step, run] of Object.entries(steps)) {
      signal.throwIfAborted();
      // Read again for each step, which can take minutes: a hidden or purged app gets no further request.
      const target = await readEnrichTarget(database, appId);
      if (!target) return;
      try {
        await run(target);
      } catch (error) {
        signal.throwIfAborted();
        failed.push(codeOf(error));
        log.error("a step of the enrichment failed", { appId, step }, error);
      }
    }
    if (failed[0]) throw new JobFailure(failed[0]);
  });

/** Those codes of the gateway that the list of ADR-0004 has or means. */
const CODES: Partial<Record<GatewayError["code"], JobErrorCode>> = {
  no_budget: "rate_limited",
  rate_limited: "rate_limited",
  github_unavailable: "github_unavailable",
  timeout: "timeout",
  invalid_response: "invalid_response",
  invalid_request: "internal_error",
  not_tested: "internal_error",
  token_refused: "connection_error",
};

function codeOf(error: unknown): JobErrorCode {
  if (error instanceof TokenError) return "connection_error";
  return error instanceof GatewayError ? (CODES[error.code] ?? "github_error") : "internal_error";
}
