import "server-only";
import { and, eq } from "drizzle-orm";
import { createHmac, timingSafeEqual } from "node:crypto";
import { z } from "zod";
import type { Database } from "@/platform/db";
import {
  readInstanceState,
  writeWithLock,
  type LockedTransaction,
} from "@/platform/db/instance-lock";
import { apps, webhookDeliveries } from "@/platform/db/schema";
import { JOBS, webJobs, type Jobs } from "@/platform/jobs";

/*
 * Webhooks speed up the sync (R-035). A delivery only says where to look: it queues a job, and the worker reads
 * the data from GitHub. It never writes data of an app and never deletes (ADR-0007). Its payload is not kept.
 */

const SYNC_EVENTS: ReadonlySet<string> = new Set([
  "repository",
  "push",
  "release",
  "issues",
  "issue_comment",
  "pull_request",
  "pull_request_review",
]);
/** GitHub sends them without a subscription, with every action, also `new_permissions_accepted`. */
const ACCESS_EVENTS: ReadonlySet<string> = new Set(["installation", "installation_repositories"]);

/** The form that the table accepts. Every event of GitHub has it. */
const STORED_EVENT = /^[a-z_]{1,40}$/;
const OTHER_EVENT = "other";

type Outcome = "sync_queued" | "reconcile_queued" | "ignored";

const SIGNATURE = /^sha256=([\da-f]{64})$/;

/** Whether GitHub signed exactly these bytes with the secret. Takes the same time for every wrong digest. */
export function isSignedWith(
  secret: string,
  { signature, rawBody }: { readonly signature: string; readonly rawBody: Uint8Array },
): boolean {
  const digest = SIGNATURE.exec(signature)?.[1];
  if (digest === undefined) return false;
  const expected = createHmac("sha256", secret).update(rawBody).digest();
  return timingSafeEqual(Buffer.from(digest, "hex"), expected);
}

/** The headers of a delivery. One that came twice is a list in one text, and so no ID. */
export const deliveryHeaders = z.strictObject({
  "X-GitHub-Delivery": z.guid(),
  "X-GitHub-Event": z.string().min(1).max(64),
});

/** All that DevBoard reads of a payload. */
export const deliveryPayload = z.looseObject({
  repository: z.looseObject({ id: z.int().positive() }).nullish(),
});

interface Delivery {
  readonly id: string;
  readonly event: string;
  readonly githubRepoId: number | undefined;
}

/**
 * Stores the ID of the delivery and queues its job, all or nothing. An ID that is stored already does nothing,
 * and neither does any delivery while nothing is set up. A delivery that fails can come again.
 */
export async function receiveDelivery(db: Database, delivery: Delivery): Promise<void> {
  const { dataGeneration: generation } = await readInstanceState(db);
  const jobs = await webJobs(db);

  // Refused while nothing is set up, and after a deletion meanwhile. Then there is nothing to sync.
  await writeWithLock(db, { lock: "key share", generation }, async (tx) => {
    const work = await findWork(tx, jobs, delivery);
    const isNew = await store(tx, delivery, work.outcome);
    // Last, because job rows are locked last (plan.md §4.2).
    if (isNew) await work.queue();
  });
}

interface Work {
  readonly outcome: Outcome;
  readonly queue: () => Promise<unknown>;
}

const NOTHING: Work = { outcome: "ignored", queue: () => Promise.resolve() };

async function findWork(
  tx: LockedTransaction,
  jobs: Pick<Jobs, "send">,
  { event, githubRepoId }: Delivery,
): Promise<Work> {
  if (ACCESS_EVENTS.has(event)) {
    const queue = () => jobs.send(tx, JOBS.installationReconcile, null);
    return { outcome: "reconcile_queued", queue };
  }
  if (!SYNC_EVENTS.has(event) || githubRepoId === undefined) return NOTHING;
  // Holds the app until the job is queued, so that a purge leaves no job behind.
  const [app] = await tx
    .select({ appId: apps.id })
    .from(apps)
    .where(and(eq(apps.githubRepoId, githubRepoId), eq(apps.visibility, "visible")))
    .for("key share");
  if (!app) return NOTHING;
  const queue = () => jobs.send(tx, JOBS.appSync, app, { priority: "webhook" });
  return { outcome: "sync_queued", queue };
}

/** `false` if the ID is stored already. The same delivery at the same moment waits here for the first one. */
async function store(tx: LockedTransaction, { id, event }: Delivery, outcome: Outcome) {
  const stored = await tx
    .insert(webhookDeliveries)
    .values({ deliveryId: id, event: STORED_EVENT.test(event) ? event : OTHER_EVENT, outcome })
    .onConflictDoNothing()
    .returning({ id: webhookDeliveries.deliveryId });
  return stored.length > 0;
}
