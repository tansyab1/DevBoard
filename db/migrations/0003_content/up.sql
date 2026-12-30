-- Content of the repositories, activity, trends and usage (architecture section 6).
-- The tables come from `platform/db/schema/content.ts` through drizzle-kit; the rest is written by hand.
-- `tests/integration/schema-core.test.ts` compares the Drizzle schema with the result of all migrations.

CREATE TABLE activity_items (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
  app_id uuid NOT NULL,
  kind text NOT NULL,
  number integer NOT NULL,
  title text NOT NULL,
  author_id bigint,
  state text NOT NULL,
  is_draft boolean DEFAULT false NOT NULL,
  opened_at timestamp with time zone NOT NULL,
  ready_at timestamp with time zone,
  closed_at timestamp with time zone,
  merged_at timestamp with time zone,
  first_owner_response_at timestamp with time zone,
  last_activity_at timestamp with time zone NOT NULL,
  is_first_time boolean DEFAULT false NOT NULL,
  url text NOT NULL,
  CONSTRAINT activity_items_kind CHECK (kind in ('issue', 'pull_request')),
  CONSTRAINT activity_items_state CHECK (state in ('open', 'closed', 'merged'))
);

CREATE TABLE app_contributors (
  app_id uuid NOT NULL,
  github_user_id bigint NOT NULL,
  commits integer NOT NULL,
  rank integer NOT NULL,
  CONSTRAINT app_contributors_pkey PRIMARY KEY(app_id,github_user_id),
  CONSTRAINT app_contributors_commits CHECK (commits >= 0),
  CONSTRAINT app_contributors_rank CHECK (rank between 1 and 10)
);

CREATE TABLE github_users (
  github_user_id bigint PRIMARY KEY NOT NULL,
  login text NOT NULL,
  display_name text,
  avatar_url text,
  is_bot boolean NOT NULL
);

CREATE TABLE inbox_dismissals (
  item_id uuid PRIMARY KEY NOT NULL,
  dismissed_at timestamp with time zone DEFAULT now() NOT NULL,
  activity_marker timestamp with time zone NOT NULL
);

CREATE TABLE metric_snapshots (
  app_id uuid NOT NULL,
  day date NOT NULL,
  stars integer,
  forks integer,
  open_issues integer,
  contributors integer,
  CONSTRAINT metric_snapshots_pkey PRIMARY KEY(app_id,day),
  CONSTRAINT metric_snapshots_counts CHECK (stars >= 0 and forks >= 0 and open_issues >= 0 and contributors >= 0)
);

CREATE TABLE milestones (
  app_id uuid NOT NULL,
  number integer NOT NULL,
  title text NOT NULL,
  progress integer NOT NULL,
  due_on timestamp with time zone,
  url text NOT NULL,
  CONSTRAINT milestones_pkey PRIMARY KEY(app_id,number),
  CONSTRAINT milestones_progress CHECK (progress between 0 and 100)
);

CREATE TABLE packages (
  app_id uuid NOT NULL,
  registry text NOT NULL,
  name text NOT NULL,
  latest_version text,
  lookup_status text DEFAULT 'pending' NOT NULL,
  checked_at timestamp with time zone,
  CONSTRAINT packages_pkey PRIMARY KEY(app_id,registry,name),
  CONSTRAINT packages_registry CHECK (registry in ('npm', 'pypi')),
  CONSTRAINT packages_lookup_status CHECK (lookup_status in ('pending', 'found', 'not_published', 'failed', 'private_not_checked')),
  CONSTRAINT packages_private_version CHECK (lookup_status <> 'private_not_checked' or latest_version is null)
);

CREATE TABLE releases (
  app_id uuid NOT NULL,
  github_release_id bigint NOT NULL,
  tag text NOT NULL,
  published_at timestamp with time zone NOT NULL,
  is_prerelease boolean NOT NULL,
  notes_source text,
  notes_html text,
  url text NOT NULL,
  CONSTRAINT releases_pkey PRIMARY KEY(app_id,github_release_id)
);

CREATE TABLE repo_documents (
  app_id uuid NOT NULL,
  path text NOT NULL,
  blob_sha text NOT NULL,
  byte_size integer NOT NULL,
  source text,
  html text,
  parsed jsonb,
  renderer_version integer,
  warning_code text,
  CONSTRAINT repo_documents_pkey PRIMARY KEY(app_id,path),
  CONSTRAINT repo_documents_byte_size CHECK (byte_size >= 0),
  CONSTRAINT repo_documents_warning_code CHECK (warning_code ~ '^[a-z_]{1,40}$')
);

CREATE TABLE star_backfills (
  app_id uuid PRIMARY KEY NOT NULL,
  status text DEFAULT 'pending' NOT NULL,
  next_page integer DEFAULT 1 NOT NULL,
  total_at_start integer NOT NULL,
  history_total integer,
  compared_total integer,
  compared_at timestamp with time zone,
  error_code text,
  CONSTRAINT star_backfills_status CHECK (status in ('pending', 'running', 'complete', 'failed')),
  CONSTRAINT star_backfills_next_page CHECK (next_page >= 1),
  CONSTRAINT star_backfills_totals CHECK (total_at_start >= 0 and history_total >= 0 and compared_total >= 0),
  CONSTRAINT star_backfills_error_code CHECK (error_code in ('access_revoked', 'connection_error', 'github_unavailable', 'github_error', 'rate_limited', 'timeout', 'invalid_response', 'worker_stopped', 'internal_error'))
);

CREATE TABLE star_history_days (
  app_id uuid NOT NULL,
  day date NOT NULL,
  new_stars integer NOT NULL,
  CONSTRAINT star_history_days_pkey PRIMARY KEY(app_id,day),
  CONSTRAINT star_history_days_new_stars CHECK (new_stars > 0)
);

CREATE TABLE usage_daily_stats (
  day date NOT NULL,
  metric text NOT NULL,
  value double precision NOT NULL,
  CONSTRAINT usage_daily_stats_pkey PRIMARY KEY(day,metric),
  CONSTRAINT usage_daily_stats_metric CHECK (metric in ('freshness_checks', 'freshness_passed', 'freshness_passed_raw', 'freshness_checks_in_limit', 'freshness_healthy_passed', 'sync_completed_scheduled', 'sync_completed_manual', 'sync_completed_webhook', 'sync_completed_import', 'sync_failed_scheduled', 'sync_failed_manual', 'sync_failed_webhook', 'sync_failed_import', 'budget_share_peak')),
  CONSTRAINT usage_daily_stats_value CHECK (value >= 0)
);

CREATE TABLE usage_events (
  event text NOT NULL,
  occurred_at timestamp with time zone DEFAULT now() NOT NULL,
  app_id uuid,
  fields jsonb DEFAULT '{}'::jsonb NOT NULL,
  CONSTRAINT usage_events_event CHECK (event in ('session_started', 'github_connected', 'import_completed', 'overview_viewed', 'sync_completed', 'sync_failed', 'inbox_item_opened', 'rate_limit_sampled', 'rate_limit_hit')),
  CONSTRAINT usage_events_fields CHECK (jsonb_typeof(fields) = 'object'),
  CONSTRAINT usage_events_app_only_in_column CHECK (not fields ?| array['app_id', 'appId'])
);

ALTER TABLE activity_items ADD CONSTRAINT activity_items_app_id_apps_id_fk FOREIGN KEY (app_id) REFERENCES apps(id) ON DELETE cascade ON UPDATE no action;
ALTER TABLE activity_items ADD CONSTRAINT activity_items_author_id_github_users_github_user_id_fk FOREIGN KEY (author_id) REFERENCES github_users(github_user_id) ON DELETE no action ON UPDATE no action;
ALTER TABLE app_contributors ADD CONSTRAINT app_contributors_app_id_apps_id_fk FOREIGN KEY (app_id) REFERENCES apps(id) ON DELETE cascade ON UPDATE no action;
ALTER TABLE app_contributors ADD CONSTRAINT app_contributors_github_user_id_github_users_github_user_id_fk FOREIGN KEY (github_user_id) REFERENCES github_users(github_user_id) ON DELETE no action ON UPDATE no action;
ALTER TABLE inbox_dismissals ADD CONSTRAINT inbox_dismissals_item_id_activity_items_id_fk FOREIGN KEY (item_id) REFERENCES activity_items(id) ON DELETE cascade ON UPDATE no action;
ALTER TABLE metric_snapshots ADD CONSTRAINT metric_snapshots_app_id_apps_id_fk FOREIGN KEY (app_id) REFERENCES apps(id) ON DELETE cascade ON UPDATE no action;
ALTER TABLE milestones ADD CONSTRAINT milestones_app_id_apps_id_fk FOREIGN KEY (app_id) REFERENCES apps(id) ON DELETE cascade ON UPDATE no action;
ALTER TABLE packages ADD CONSTRAINT packages_app_id_apps_id_fk FOREIGN KEY (app_id) REFERENCES apps(id) ON DELETE cascade ON UPDATE no action;
ALTER TABLE releases ADD CONSTRAINT releases_app_id_apps_id_fk FOREIGN KEY (app_id) REFERENCES apps(id) ON DELETE cascade ON UPDATE no action;
ALTER TABLE repo_documents ADD CONSTRAINT repo_documents_app_id_apps_id_fk FOREIGN KEY (app_id) REFERENCES apps(id) ON DELETE cascade ON UPDATE no action;
ALTER TABLE star_backfills ADD CONSTRAINT star_backfills_app_id_apps_id_fk FOREIGN KEY (app_id) REFERENCES apps(id) ON DELETE cascade ON UPDATE no action;
ALTER TABLE star_history_days ADD CONSTRAINT star_history_days_app_id_apps_id_fk FOREIGN KEY (app_id) REFERENCES apps(id) ON DELETE cascade ON UPDATE no action;
ALTER TABLE usage_events ADD CONSTRAINT usage_events_app_id_apps_id_fk FOREIGN KEY (app_id) REFERENCES apps(id) ON DELETE set null ON UPDATE no action;
CREATE UNIQUE INDEX activity_items_app_kind_number ON activity_items USING btree (app_id,kind,number);
CREATE INDEX activity_items_author_id ON activity_items USING btree (author_id);
CREATE INDEX activity_items_waiting ON activity_items USING btree ((coalesce(ready_at, opened_at)),id) WHERE state = 'open' and not is_draft and first_owner_response_at is null;
CREATE INDEX activity_items_latest ON activity_items USING btree (app_id,kind,last_activity_at DESC NULLS FIRST);
CREATE INDEX app_contributors_github_user_id ON app_contributors USING btree (github_user_id);
CREATE INDEX releases_newest ON releases USING btree (app_id,published_at DESC NULLS FIRST);
CREATE INDEX usage_events_event_occurred_at ON usage_events USING btree (event,occurred_at);
CREATE INDEX usage_events_app_id ON usage_events USING btree (app_id);

-- PostgreSQL keeps samples of each column in pg_statistic, also after the row is gone (ADR-0007). As in
-- 0002_core this covers every column with text. It also covers the numbers that GitHub gives to people and
-- releases, because such a number leads back to a person as well as the login does.
ALTER TABLE activity_items
  ALTER COLUMN kind SET STATISTICS 0,
  ALTER COLUMN title SET STATISTICS 0,
  ALTER COLUMN author_id SET STATISTICS 0,
  ALTER COLUMN state SET STATISTICS 0,
  ALTER COLUMN url SET STATISTICS 0;
ALTER TABLE app_contributors
  ALTER COLUMN github_user_id SET STATISTICS 0;
ALTER TABLE github_users
  ALTER COLUMN github_user_id SET STATISTICS 0,
  ALTER COLUMN login SET STATISTICS 0,
  ALTER COLUMN display_name SET STATISTICS 0,
  ALTER COLUMN avatar_url SET STATISTICS 0;
ALTER TABLE milestones
  ALTER COLUMN title SET STATISTICS 0,
  ALTER COLUMN url SET STATISTICS 0;
ALTER TABLE packages
  ALTER COLUMN registry SET STATISTICS 0,
  ALTER COLUMN name SET STATISTICS 0,
  ALTER COLUMN latest_version SET STATISTICS 0,
  ALTER COLUMN lookup_status SET STATISTICS 0;
ALTER TABLE releases
  ALTER COLUMN github_release_id SET STATISTICS 0,
  ALTER COLUMN tag SET STATISTICS 0,
  ALTER COLUMN notes_source SET STATISTICS 0,
  ALTER COLUMN notes_html SET STATISTICS 0,
  ALTER COLUMN url SET STATISTICS 0;
ALTER TABLE repo_documents
  ALTER COLUMN path SET STATISTICS 0,
  ALTER COLUMN blob_sha SET STATISTICS 0,
  ALTER COLUMN source SET STATISTICS 0,
  ALTER COLUMN html SET STATISTICS 0,
  ALTER COLUMN parsed SET STATISTICS 0,
  ALTER COLUMN warning_code SET STATISTICS 0;
ALTER TABLE star_backfills
  ALTER COLUMN status SET STATISTICS 0,
  ALTER COLUMN error_code SET STATISTICS 0;
ALTER TABLE usage_daily_stats
  ALTER COLUMN metric SET STATISTICS 0;
ALTER TABLE usage_events
  ALTER COLUMN event SET STATISTICS 0,
  ALTER COLUMN fields SET STATISTICS 0;

-- 0001_roles lets the runtime role read and write the rows of every new table. Nobody changes an event.
-- The foreign key that empties `app_id` runs with the rights of the owner and does not need this one.
REVOKE UPDATE ON usage_events FROM devboard_app;
