import "server-only";
import { sql, type SQL } from "drizzle-orm";
import {
  bigint,
  boolean,
  check,
  doublePrecision,
  index,
  integer,
  jsonb,
  pgTable,
  primaryKey,
  text,
  timestamp,
  uniqueIndex,
  uuid,
  type AnyPgColumn,
} from "drizzle-orm/pg-core";

/*
 * Identity, connection, apps, sync and limits (architecture §6). `db/migrations/0002_core/up.sql` creates
 * these tables, `0004_sync_attempts` adds two columns to `apps`, and `schema-core.test.ts` compares both sides.
 * The jobs of pg-boss have no table here, because only pg-boss reads and writes them.
 *
 * What Drizzle cannot express stands only in the migration: `SET STATISTICS 0` and the rights.
 */

const time = (name: string) => timestamp(name, { withTimezone: true });
/** A number that GitHub gives. It stays far below 2^53. */
const githubId = (name: string) => bigint(name, { mode: "number" });
/** Key of a table that has one row at most. */
const onlyRow = () => boolean("only_row").primaryKey().default(true);
const lower = (column: AnyPgColumn): SQL => sql`lower(${column})`;

/** The codes of `SyncErrorCode` in the API contract. Never a message, because it could hold a name. */
export const SYNC_ERROR_CODES = [
  "access_revoked",
  "connection_error",
  "github_unavailable",
  "github_error",
  "rate_limited",
  "timeout",
  "invalid_response",
  "worker_stopped",
  "internal_error",
] as const;
const isSyncErrorCode = (column: AnyPgColumn): SQL =>
  sql`${column} in ('access_revoked', 'connection_error', 'github_unavailable', 'github_error', 'rate_limited', 'timeout', 'invalid_response', 'worker_stopped', 'internal_error')`;

/** One row, made by the migration. Its lock orders deletions and inserts (ADR-0007). */
export const instanceState = pgTable(
  "instance_state",
  {
    onlyRow: onlyRow(),
    status: text({ enum: ["unconfigured", "onboarding", "active"] })
      .notNull()
      .default("unconfigured"),
    dataGeneration: integer("data_generation").notNull().default(0),
    /** A UUIDv7 that the browser chose. It holds the time of the deletion and nothing else. */
    lastDeletionId: uuid("last_deletion_id"),
    nextSlotNumber: integer("next_slot_number").notNull().default(0),
    syncIntervalMinutes: integer("sync_interval_minutes").notNull().default(15),
    includeForks: boolean("include_forks").notNull().default(false),
    includeArchived: boolean("include_archived").notNull().default(true),
  },
  (table) => [
    check("instance_state_only_row", sql`${table.onlyRow}`),
    check(
      "instance_state_status",
      sql`${table.status} in ('unconfigured', 'onboarding', 'active')`,
    ),
    check("instance_state_interval", sql`${table.syncIntervalMinutes} in (5, 10, 15)`),
    check("instance_state_next_slot", sql`${table.nextSlotNumber} >= 0`),
  ],
);

export const ownerProfile = pgTable(
  "owner_profile",
  {
    onlyRow: onlyRow(),
    githubUserId: githubId("github_user_id").notNull(),
    login: text().notNull(),
    displayName: text("display_name"),
    avatarUrl: text("avatar_url"),
  },
  (table) => [check("owner_profile_only_row", sql`${table.onlyRow}`)],
);

export const sessions = pgTable(
  "sessions",
  {
    /** SHA-256 of the token, in hex. The token itself is only in the cookie (ADR-0003). */
    tokenHash: text("token_hash").primaryKey(),
    createdAt: time("created_at").notNull().defaultNow(),
    lastSeenAt: time("last_seen_at").notNull().defaultNow(),
    absoluteExpiresAt: time("absolute_expires_at").notNull(),
  },
  (table) => [check("sessions_token_hash", sql`${table.tokenHash} ~ '^[0-9a-f]{64}$'`)],
);

/** The one installation of the GitHub App. It never holds a token (ADR-0002). */
export const githubConnection = pgTable(
  "github_connection",
  {
    onlyRow: onlyRow(),
    installationId: githubId("installation_id"),
    accountId: githubId("account_id"),
    repositorySelection: text("repository_selection", { enum: ["all", "selected"] }),
    permissions: jsonb().$type<Record<string, string>>().notNull().default({}),
    status: text({
      enum: ["not_installed", "checking", "connected", "suspended", "excess_permissions"],
    }).notNull(),
  },
  (table) => [
    check("github_connection_only_row", sql`${table.onlyRow}`),
    check("github_connection_selection", sql`${table.repositorySelection} in ('all', 'selected')`),
    check("github_connection_permissions", sql`jsonb_typeof(${table.permissions}) = 'object'`),
    check(
      "github_connection_status",
      sql`${table.status} in ('not_installed', 'checking', 'connected', 'suspended', 'excess_permissions')`,
    ),
  ],
);

/** What GitHub grants, for the import preview. A purge deletes the row of the repository. */
export const grantedRepositories = pgTable("granted_repositories", {
  githubRepoId: githubId("github_repo_id").primaryKey(),
  fullName: text("full_name").notNull(),
  isPrivate: boolean("is_private").notNull(),
  isFork: boolean("is_fork").notNull(),
  isArchived: boolean("is_archived").notNull(),
});

/** Purged repositories. The ID is all that stays: no name and no date (ADR-0007). */
export const excludedRepositories = pgTable("excluded_repositories", {
  githubRepoId: githubId("github_repo_id").primaryKey(),
});

export const apps = pgTable(
  "apps",
  {
    /** Random, because a UUIDv7 would tell when the app was imported. */
    id: uuid().primaryKey().defaultRandom(),
    githubRepoId: githubId("github_repo_id").notNull().unique("apps_github_repo_id"),
    ownerLogin: text("owner_login").notNull(),
    name: text().notNull(),
    isPrivate: boolean("is_private").notNull(),
    isArchived: boolean("is_archived").notNull(),
    description: text(),
    topics: text().array().notNull().default([]),
    licence: text(),
    homepageUrl: text("homepage_url"),
    /** Counts are empty until GitHub has given them, so that an unknown one never shows as 0. */
    stars: integer(),
    forks: integer(),
    /** Without pull requests. */
    openIssues: integer("open_issues"),
    contributors: integer(),
    commits: integer(),
    lastCommitAt: time("last_commit_at"),
    /** Status and links that a valid `.devboard.yml` sets. */
    configStatus: text("config_status", {
      enum: ["idea", "building", "released", "maintained", "archived"],
    }),
    configLinks: jsonb("config_links").$type<readonly unknown[]>().notNull().default([]),
    visibility: text({ enum: ["visible", "hidden"] })
      .notNull()
      .default("visible"),
    hiddenAt: time("hidden_at"),
    syncGeneration: integer("sync_generation").notNull().default(0),
    /** When the stored sync started, by the clock of the database. */
    lastSyncedAt: time("last_synced_at"),
    /** When the last attempt started, successful or not. The tick takes the oldest first (R-032 rule 8). */
    lastAttemptAt: time("last_attempt_at"),
    /** The last daily full pass (ADR-0005). It is empty until there was one. */
    lastFullSyncAt: time("last_full_sync_at"),
    nextSyncAt: time("next_sync_at").notNull().defaultNow(),
    /** Place inside the sync period, from 0 to below 1 (ADR-0005). */
    syncSlot: doublePrecision("sync_slot").notNull(),
    consecutiveFailures: integer("consecutive_failures").notNull().default(0),
    lastErrorCode: text("last_error_code", { enum: SYNC_ERROR_CODES }),
  },
  (table) => [
    uniqueIndex("apps_full_name").on(lower(table.ownerLogin), lower(table.name)),
    index("apps_due").on(table.visibility, table.nextSyncAt),
    check(
      "apps_counts",
      sql`${table.stars} >= 0 and ${table.forks} >= 0 and ${table.openIssues} >= 0 and ${table.contributors} >= 0 and ${table.commits} >= 0`,
    ),
    check(
      "apps_config_status",
      sql`${table.configStatus} in ('idea', 'building', 'released', 'maintained', 'archived')`,
    ),
    check("apps_config_links", sql`jsonb_typeof(${table.configLinks}) = 'array'`),
    check("apps_visibility", sql`${table.visibility} in ('visible', 'hidden')`),
    check(
      "apps_hidden_at",
      sql`(${table.visibility} = 'hidden') = (${table.hiddenAt} is not null)`,
    ),
    check("apps_sync_slot", sql`${table.syncSlot} >= 0 and ${table.syncSlot} < 1`),
    check("apps_consecutive_failures", sql`${table.consecutiveFailures} >= 0`),
    check("apps_last_error_code", isSyncErrorCode(table.lastErrorCode)),
  ],
);

const appId = () =>
  uuid("app_id")
    .notNull()
    .references(() => apps.id, { onDelete: "cascade" });

/** What GitHub needs to answer `304`. */
export const httpValidators = pgTable(
  "http_validators",
  {
    appId: appId(),
    /** A fixed name such as `issues`. The check refuses every address, which would hold a name. */
    resource: text().notNull(),
    etag: text(),
    /** HTTP dates have whole seconds, so `toUTCString()` gives back what GitHub sent. */
    lastModified: time("last_modified"),
  },
  (table) => [
    primaryKey({ name: "http_validators_pkey", columns: [table.appId, table.resource] }),
    check("http_validators_resource", sql`${table.resource} ~ '^[a-z_]{1,40}$'`),
  ],
);

export const syncRuns = pgTable(
  "sync_runs",
  {
    id: uuid().primaryKey().defaultRandom(),
    trigger: text({ enum: ["scheduled", "manual", "webhook", "import"] }).notNull(),
    scope: text({ enum: ["all", "app"] }).notNull(),
    status: text({ enum: ["queued", "running", "completed", "stopped"] })
      .notNull()
      .default("queued"),
    total: integer().notNull(),
    succeeded: integer().notNull().default(0),
    failed: integer().notNull().default(0),
    startedAt: time("started_at").notNull().defaultNow(),
    finishedAt: time("finished_at"),
  },
  (table) => [
    index("sync_runs_status_started_at").on(table.status, table.startedAt),
    check(
      "sync_runs_trigger",
      sql`${table.trigger} in ('scheduled', 'manual', 'webhook', 'import')`,
    ),
    check("sync_runs_scope", sql`${table.scope} in ('all', 'app')`),
    check(
      "sync_runs_status",
      sql`${table.status} in ('queued', 'running', 'completed', 'stopped')`,
    ),
    check(
      "sync_runs_counts",
      sql`${table.succeeded} >= 0 and ${table.failed} >= 0 and ${table.succeeded} + ${table.failed} <= ${table.total}`,
    ),
  ],
);

export const syncRunItems = pgTable(
  "sync_run_items",
  {
    runId: uuid("run_id")
      .notNull()
      .references(() => syncRuns.id, { onDelete: "cascade" }),
    appId: appId(),
    status: text({ enum: ["waiting", "deferred", "running", "succeeded", "failed"] })
      .notNull()
      .default("waiting"),
    errorCode: text("error_code", { enum: SYNC_ERROR_CODES }),
    deferredReason: text("deferred_reason", { enum: ["budget", "rate_limit"] }),
    expectedAt: time("expected_at"),
    durationMs: integer("duration_ms"),
  },
  (table) => [
    // Also the index on `run_id`.
    primaryKey({ name: "sync_run_items_pkey", columns: [table.runId, table.appId] }),
    index("sync_run_items_app_id").on(table.appId),
    check(
      "sync_run_items_status",
      sql`${table.status} in ('waiting', 'deferred', 'running', 'succeeded', 'failed')`,
    ),
    check("sync_run_items_error_code", isSyncErrorCode(table.errorCode)),
    check(
      "sync_run_items_deferred_reason",
      sql`${table.deferredReason} in ('budget', 'rate_limit')`,
    ),
    check("sync_run_items_duration", sql`${table.durationMs} >= 0`),
  ],
);

/** The budget of GitHub's two limits. The tokens are released evenly, so they have fractions (ADR-0005). */
export const rateLimitState = pgTable(
  "rate_limit_state",
  {
    resource: text({ enum: ["rest", "graphql"] }).primaryKey(),
    limit: integer().notNull(),
    used: integer().notNull().default(0),
    resetAt: time("reset_at"),
    blockedUntil: time("blocked_until"),
    scheduledTokens: doublePrecision("scheduled_tokens").notNull().default(0),
    starTokens: doublePrecision("star_tokens").notNull().default(0),
    refilledAt: time("refilled_at").notNull().defaultNow(),
  },
  (table) => [
    check("rate_limit_state_resource", sql`${table.resource} in ('rest', 'graphql')`),
    check(
      "rate_limit_state_amounts",
      sql`${table.limit} >= 0 and ${table.used} >= 0 and ${table.scheduledTokens} >= 0 and ${table.starTokens} >= 0`,
    ),
  ],
);

/** The heartbeat of the one worker that holds the lock (ADR-0004). */
export const workerState = pgTable(
  "worker_state",
  {
    onlyRow: onlyRow(),
    startedAt: time("started_at").notNull(),
    seenAt: time("seen_at").notNull(),
  },
  (table) => [check("worker_state_only_row", sql`${table.onlyRow}`)],
);

/** Times without sync that the freshness metric leaves out. `ended_at` is empty while a pause lasts. */
export const syncPauses = pgTable(
  "sync_pauses",
  {
    id: uuid().primaryKey().defaultRandom(),
    kind: text({ enum: ["worker_stop", "outage", "outage_partial", "rate_limit"] }).notNull(),
    startedAt: time("started_at").notNull(),
    endedAt: time("ended_at"),
  },
  (table) => [
    index("sync_pauses_started_at").on(table.startedAt),
    check(
      "sync_pauses_kind",
      sql`${table.kind} in ('worker_stop', 'outage', 'outage_partial', 'rate_limit')`,
    ),
    // A range that ends before it starts would make every query of the metric fail.
    check("sync_pauses_order", sql`${table.endedAt} >= ${table.startedAt}`),
  ],
);

/** Deliveries that were accepted, so that a repeated one does nothing. The payload is never stored. */
export const webhookDeliveries = pgTable(
  "webhook_deliveries",
  {
    deliveryId: uuid("delivery_id").primaryKey(),
    event: text().notNull(),
    receivedAt: time("received_at").notNull().defaultNow(),
    outcome: text().notNull(),
  },
  (table) => [
    // No document lists the values. The form refuses every sentence, address and repository name.
    check("webhook_deliveries_event", sql`${table.event} ~ '^[a-z_]{1,40}$'`),
    check("webhook_deliveries_outcome", sql`${table.outcome} ~ '^[a-z_]{1,40}$'`),
  ],
);
