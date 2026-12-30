import "server-only";

/**
 * Every migration in `db/migrations`, in order. A new migration adds its name here, and a test compares
 * the list with the folder. `web` and `worker` know from it what must have run, without reading files.
 */
export const MIGRATION_NAMES: readonly string[] = [
  "0001_roles",
  "0002_core",
  "0003_content",
  "0004_sync_attempts",
  "0005_release_notes",
  "0006_totals_done",
  "0007_first_time_unknown",
];
