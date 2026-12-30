import "server-only";
import { sql, type SQL } from "drizzle-orm";
import {
  bigint,
  boolean,
  check,
  date,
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
import { apps, SYNC_ERROR_CODES } from "./core";

/*
 * Repository content, activity, trends and usage (architecture §6). `db/migrations/0003_content/up.sql`
 * creates these tables, `0005_release_notes` adds two columns to `releases`, `0006_totals_done` one metric name,
 * and `0007_first_time_unknown` lets `is_first_time` be empty. `schema-core.test.ts` compares the migrations with this file for the whole schema.
 *
 * Every child of an app goes with it, except usage events. What Drizzle cannot express stands only in the
 * migration: `SET STATISTICS 0` and the rights.
 */

const time = (name: string) => timestamp(name, { withTimezone: true });
const githubId = (name: string) => bigint(name, { mode: "number" });
const appId = () =>
  uuid("app_id")
    .notNull()
    .references(() => apps.id, { onDelete: "cascade" });

/** The known files of a repository. A file that was not read has a code instead of its text. */
export const repoDocuments = pgTable(
  "repo_documents",
  {
    appId: appId(),
    path: text().notNull(),
    blobSha: text("blob_sha").notNull(),
    byteSize: integer("byte_size").notNull(),
    source: text(),
    html: text(),
    parsed: jsonb().$type<unknown>(),
    /**
     * Version of the pipeline that made `html`, or of the list of fields that `source` was cut down to. Also
     * after a failure, so that only another version tries again. Empty if the text is stored as it was read.
     */
    rendererVersion: integer("renderer_version"),
    warningCode: text("warning_code"),
  },
  (table) => [
    primaryKey({ name: "repo_documents_pkey", columns: [table.appId, table.path] }),
    check("repo_documents_byte_size", sql`${table.byteSize} >= 0`),
    // No document lists the values. The form refuses every sentence, address and file content.
    check("repo_documents_warning_code", sql`${table.warningCode} ~ '^[a-z_]{1,40}$'`),
  ],
);

/** Open milestones only. */
export const milestones = pgTable(
  "milestones",
  {
    appId: appId(),
    number: integer().notNull(),
    title: text().notNull(),
    /** Closed issues in percent. */
    progress: integer().notNull(),
    /** The moment that GitHub gives, although it shows a day. */
    dueOn: time("due_on"),
    url: text().notNull(),
  },
  (table) => [
    primaryKey({ name: "milestones_pkey", columns: [table.appId, table.number] }),
    check("milestones_progress", sql`${table.progress} between 0 and 100`),
  ],
);

/** The newest 10 published releases of an app. */
export const releases = pgTable(
  "releases",
  {
    appId: appId(),
    githubReleaseId: githubId("github_release_id").notNull(),
    tag: text().notNull(),
    publishedAt: time("published_at").notNull(),
    isPrerelease: boolean("is_prerelease").notNull(),
    notesSource: text("notes_source"),
    notesHtml: text("notes_html"),
    url: text().notNull(),
    /**
     * Version of the pipeline that made `notesHtml`, also after a failure, so that only another version tries again.
     * Empty with a source and no code: nobody has parsed the notes yet.
     */
    rendererVersion: integer("renderer_version"),
    /** Why the notes are missing. */
    warningCode: text("warning_code"),
  },
  (table) => [
    primaryKey({ name: "releases_pkey", columns: [table.appId, table.githubReleaseId] }),
    // The same form as in `repo_documents`.
    check("releases_warning_code", sql`${table.warningCode} ~ '^[a-z_]{1,40}$'`),
    // `nullsFirst` is what `ORDER BY … DESC` means. Drizzle's default would not serve that order.
    index("releases_newest").on(table.appId, table.publishedAt.desc().nullsFirst()),
  ],
);

export const packages = pgTable(
  "packages",
  {
    appId: appId(),
    registry: text({ enum: ["npm", "pypi"] }).notNull(),
    name: text().notNull(),
    latestVersion: text("latest_version"),
    lookupStatus: text("lookup_status", {
      enum: ["pending", "found", "not_published", "failed", "private_not_checked"],
    })
      .notNull()
      .default("pending"),
    checkedAt: time("checked_at"),
  },
  (table) => [
    primaryKey({ name: "packages_pkey", columns: [table.appId, table.registry, table.name] }),
    check("packages_registry", sql`${table.registry} in ('npm', 'pypi')`),
    check(
      "packages_lookup_status",
      sql`${table.lookupStatus} in ('pending', 'found', 'not_published', 'failed', 'private_not_checked')`,
    ),
    // The version of a private repository is deleted with the change of its status (ADR-0006).
    check(
      "packages_private_version",
      sql`${table.lookupStatus} <> 'private_not_checked' or ${table.latestVersion} is null`,
    ),
  ],
);

/** Authors and contributors. The clean-up deletes those that no row refers to (ADR-0007). */
export const githubUsers = pgTable("github_users", {
  githubUserId: githubId("github_user_id").primaryKey(),
  login: text().notNull(),
  displayName: text("display_name"),
  avatarUrl: text("avatar_url"),
  isBot: boolean("is_bot").notNull(),
});

/** The top 10 of an app. */
export const appContributors = pgTable(
  "app_contributors",
  {
    appId: appId(),
    /** Without a cascade, so that a person who is still needed cannot be deleted. */
    githubUserId: githubId("github_user_id")
      .notNull()
      .references(() => githubUsers.githubUserId),
    commits: integer().notNull(),
    rank: integer().notNull(),
  },
  (table) => [
    primaryKey({ name: "app_contributors_pkey", columns: [table.appId, table.githubUserId] }),
    index("app_contributors_github_user_id").on(table.githubUserId),
    check("app_contributors_commits", sql`${table.commits} >= 0`),
    check("app_contributors_rank", sql`${table.rank} between 1 and 10`),
  ],
);

/** Issues and pull requests, without their text. */
export const activityItems = pgTable(
  "activity_items",
  {
    /** The opaque ID of an inbox item in the API. */
    id: uuid().primaryKey().defaultRandom(),
    appId: appId(),
    kind: text({ enum: ["issue", "pull_request"] }).notNull(),
    number: integer().notNull(),
    title: text().notNull(),
    /** Empty if the GitHub account was deleted. */
    authorId: githubId("author_id").references(() => githubUsers.githubUserId),
    state: text({ enum: ["open", "closed", "merged"] }).notNull(),
    isDraft: boolean("is_draft").notNull().default(false),
    openedAt: time("opened_at").notNull(),
    /** When a pull request last left draft. */
    readyAt: time("ready_at"),
    closedAt: time("closed_at"),
    mergedAt: time("merged_at"),
    firstOwnerResponseAt: time("first_owner_response_at"),
    lastActivityAt: time("last_activity_at").notNull(),
    /** Empty until `app-enrich` has looked, and then for good unless a sync brings an earlier item. */
    isFirstTime: boolean("is_first_time"),
    url: text().notNull(),
  },
  (table) => [
    uniqueIndex("activity_items_app_kind_number").on(table.appId, table.kind, table.number),
    index("activity_items_author_id").on(table.authorId),
    // Longest waiting first, as in the inbox. Whether the author is a community member is known only in
    // `github_users` and `owner_profile`.
    index("activity_items_waiting")
      .on(sql`(coalesce(${table.readyAt}, ${table.openedAt}))`, table.id)
      .where(
        sql`${table.state} = 'open' and not ${table.isDraft} and ${table.firstOwnerResponseAt} is null`,
      ),
    index("activity_items_latest").on(
      table.appId,
      table.kind,
      table.lastActivityAt.desc().nullsFirst(),
    ),
    check("activity_items_kind", sql`${table.kind} in ('issue', 'pull_request')`),
    check("activity_items_state", sql`${table.state} in ('open', 'closed', 'merged')`),
  ],
);

/** An item stays dismissed while its last activity is not after the marker. */
export const inboxDismissals = pgTable("inbox_dismissals", {
  itemId: uuid("item_id")
    .primaryKey()
    .references(() => activityItems.id, { onDelete: "cascade" }),
  dismissedAt: time("dismissed_at").notNull().defaultNow(),
  activityMarker: time("activity_marker").notNull(),
});

/** One row per app and UTC day. A number that GitHub has not given yet is empty and never 0. */
export const metricSnapshots = pgTable(
  "metric_snapshots",
  {
    appId: appId(),
    day: date().notNull(),
    stars: integer(),
    forks: integer(),
    openIssues: integer("open_issues"),
    contributors: integer(),
  },
  (table) => [
    primaryKey({ name: "metric_snapshots_pkey", columns: [table.appId, table.day] }),
    check(
      "metric_snapshots_counts",
      sql`${table.stars} >= 0 and ${table.forks} >= 0 and ${table.openIssues} >= 0 and ${table.contributors} >= 0`,
    ),
  ],
);

/** Only days with stars. A day is one of GitHub's calendar, which may not be UTC. */
export const starHistoryDays = pgTable(
  "star_history_days",
  {
    appId: appId(),
    day: date().notNull(),
    newStars: integer("new_stars").notNull(),
  },
  (table) => [
    primaryKey({ name: "star_history_days_pkey", columns: [table.appId, table.day] }),
    check("star_history_days_new_stars", sql`${table.newStars} > 0`),
  ],
);

const isSyncErrorCode = (column: AnyPgColumn): SQL =>
  sql`${column} in ('access_revoked', 'connection_error', 'github_unavailable', 'github_error', 'rate_limited', 'timeout', 'invalid_response', 'worker_stopped', 'internal_error')`;

/** Progress and total check of the star history (ADR-0005). */
export const starBackfills = pgTable(
  "star_backfills",
  {
    appId: uuid("app_id")
      .primaryKey()
      .references(() => apps.id, { onDelete: "cascade" }),
    status: text({ enum: ["pending", "running", "complete", "failed"] })
      .notNull()
      .default("pending"),
    nextPage: integer("next_page").notNull().default(1),
    totalAtStart: integer("total_at_start").notNull(),
    historyTotal: integer("history_total"),
    comparedTotal: integer("compared_total"),
    comparedAt: time("compared_at"),
    errorCode: text("error_code", { enum: SYNC_ERROR_CODES }),
  },
  (table) => [
    check(
      "star_backfills_status",
      sql`${table.status} in ('pending', 'running', 'complete', 'failed')`,
    ),
    check("star_backfills_next_page", sql`${table.nextPage} >= 1`),
    check(
      "star_backfills_totals",
      sql`${table.totalAtStart} >= 0 and ${table.historyTotal} >= 0 and ${table.comparedTotal} >= 0`,
    ),
    check("star_backfills_error_code", isSyncErrorCode(table.errorCode)),
  ],
);

/** The nine events of R-042. */
export const usageEvents = pgTable(
  "usage_events",
  {
    event: text({
      enum: [
        "session_started",
        "github_connected",
        "import_completed",
        "overview_viewed",
        "sync_completed",
        "sync_failed",
        "inbox_item_opened",
        "rate_limit_sampled",
        "rate_limit_hit",
      ],
    }).notNull(),
    occurredAt: time("occurred_at").notNull().defaultNow(),
    /** Becomes empty with the app, so that the event keeps no trace of it (ADR-0007). */
    appId: uuid("app_id").references(() => apps.id, { onDelete: "set null" }),
    fields: jsonb().$type<Readonly<Record<string, string | number>>>().notNull().default({}),
  },
  (table) => [
    index("usage_events_event_occurred_at").on(table.event, table.occurredAt),
    index("usage_events_app_id").on(table.appId),
    check(
      "usage_events_event",
      sql`${table.event} in ('session_started', 'github_connected', 'import_completed', 'overview_viewed', 'sync_completed', 'sync_failed', 'inbox_item_opened', 'rate_limit_sampled', 'rate_limit_hit')`,
    ),
    check("usage_events_fields", sql`jsonb_typeof(${table.fields}) = 'object'`),
    // The ID of the app belongs in its column. In `fields` it would outlive the app.
    check("usage_events_app_only_in_column", sql`not ${table.fields} ?| array['app_id', 'appId']`),
  ],
);

/** Numbers of one day for the whole instance. */
export const usageDailyStats = pgTable(
  "usage_daily_stats",
  {
    day: date().notNull(),
    metric: text({
      enum: [
        "freshness_checks",
        "freshness_passed",
        "freshness_passed_raw",
        "freshness_checks_in_limit",
        "freshness_healthy_passed",
        "sync_completed_scheduled",
        "sync_completed_manual",
        "sync_completed_webhook",
        "sync_completed_import",
        "sync_failed_scheduled",
        "sync_failed_manual",
        "sync_failed_webhook",
        "sync_failed_import",
        "budget_share_peak",
        // Not a number to show: this day has all its totals (RF-2).
        "totals_done",
      ],
    }).notNull(),
    /** A count, or a share from 0 to 1. */
    value: doublePrecision().notNull(),
  },
  (table) => [
    primaryKey({ name: "usage_daily_stats_pkey", columns: [table.day, table.metric] }),
    check(
      "usage_daily_stats_metric",
      sql`${table.metric} in ('freshness_checks', 'freshness_passed', 'freshness_passed_raw', 'freshness_checks_in_limit', 'freshness_healthy_passed', 'sync_completed_scheduled', 'sync_completed_manual', 'sync_completed_webhook', 'sync_completed_import', 'sync_failed_scheduled', 'sync_failed_manual', 'sync_failed_webhook', 'sync_failed_import', 'budget_share_peak', 'totals_done')`,
    ),
    check("usage_daily_stats_value", sql`${table.value} >= 0`),
  ],
);
