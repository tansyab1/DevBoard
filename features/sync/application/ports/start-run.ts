import "server-only";
import type { LockedTransaction } from "@/platform/db/instance-lock";
import type { components } from "@/platform/http/api-types.gen";
import { findActiveRun, insertRun, prepareStart, type StartedBy } from "../../infrastructure/runs";

type Kind = components["schemas"]["SyncRun"]["kind"];

/** Architecture §6, "Active run". */
const STARTED_BY: Readonly<Record<Kind, StartedBy>> = {
  import: { trigger: "import", scope: "all" },
  refresh_all: { trigger: "manual", scope: "all" },
  refresh_app: { trigger: "manual", scope: "app" },
};

/**
 * Starts a run for the apps inside the caller's transaction, or returns the matching run that is
 * still active (`isNew: false`). `null` means that there is no run: no app of the list is visible.
 * `"visible"` stands for the list of all visible apps.
 *
 * An app must be stored before this call. Afterwards the caller queues one `app-sync` for each of the
 * returned `appIds`, in their order. They are empty if the run is not new.
 */
type StartSyncRun = (
  tx: LockedTransaction,
  input: { readonly kind: Kind; readonly appIds: readonly string[] | "visible" },
) => Promise<{
  readonly runId: string;
  readonly isNew: boolean;
  readonly appIds: readonly string[];
} | null>;

export const startSyncRun: StartSyncRun = async (tx, { kind, appIds }) => {
  const visible = await prepareStart(tx, appIds);
  const startedBy = STARTED_BY[kind];
  const active = await findActiveRun(tx, startedBy, visible);
  if (active) return { runId: active, isNew: false, appIds: [] };
  if (visible.length === 0) return null;
  const runId = await insertRun(tx, { ...startedBy, status: "queued" }, visible);
  return { runId, isNew: true, appIds: visible };
};
