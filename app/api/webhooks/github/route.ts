import { defineRoute } from "@/app/api/_route/define-route";
import {
  deliveryHeaders,
  deliveryPayload,
  isSignedWith,
  receiveDelivery,
} from "@/features/sync/application/webhooks";
import { getConfig } from "@/platform/config";
import { getWebDatabase } from "@/platform/db";
import { validate } from "@/platform/http/validate";
import type { Logger } from "@/platform/logging";

const secret = () => getConfig("web").githubWebhookSecret;
/** GitHub waits for 10 seconds, and a database that is silent would take longer. */
const ANSWER_LIMIT_MS = 8_000;

/** Receives a delivery of GitHub (R-035). The kit reads the body and checks its signature before this. */
export const POST = defineRoute({
  route: "/api/webhooks/github",
  access: "signature",
  signatureHeader: "X-Hub-Signature-256",
  isConfigured: () => secret() !== undefined,
  verifySignature: (delivery) => {
    const configured = secret();
    return configured !== undefined && isSignedWith(configured, delivery);
  },
  body: deliveryPayload,
  handler: async ({ headers, body, log }) => {
    const { "X-GitHub-Delivery": id, "X-GitHub-Event": event } = validate(deliveryHeaders, {
      "X-GitHub-Delivery": headers.get("X-GitHub-Delivery"),
      "X-GitHub-Event": headers.get("X-GitHub-Event"),
    });
    const githubRepoId = body.repository?.id;
    await inTime(receiveDelivery(getWebDatabase(), { id, event, githubRepoId }), log);
    return new Response(null, { status: 202 });
  },
});

/**
 * Fails when the work takes too long. The work goes on, and may still store the delivery. If it fails then,
 * the answer cannot say so any more, so the log does: with the class and the codes of the error.
 */
async function inTime(work: Promise<void>, log: Logger): Promise<void> {
  let timer: NodeJS.Timeout | undefined;
  const late = new Promise<never>((_resolve, reject) => {
    const fail = () => {
      reject(new Error("The delivery was not stored in time."));
      work.catch((error: unknown) => log.error("a delivery failed after its answer", {}, error));
    };
    timer = setTimeout(fail, ANSWER_LIMIT_MS);
  });
  try {
    await Promise.race([work, late]);
  } finally {
    clearTimeout(timer);
  }
}
