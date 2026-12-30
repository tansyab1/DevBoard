-- Identity, connection, apps, sync, limits (architecture section 6) and the schema of pg-boss (ADR-0004).
-- The tables come from `platform/db/schema/core.ts` through drizzle-kit; the rest is written by hand.
-- `tests/integration/schema-core.test.ts` compares both sources with the result.

CREATE TABLE apps (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
  github_repo_id bigint NOT NULL,
  owner_login text NOT NULL,
  name text NOT NULL,
  is_private boolean NOT NULL,
  is_archived boolean NOT NULL,
  description text,
  topics text[] DEFAULT '{}' NOT NULL,
  licence text,
  homepage_url text,
  stars integer,
  forks integer,
  open_issues integer,
  contributors integer,
  commits integer,
  last_commit_at timestamp with time zone,
  config_status text,
  config_links jsonb DEFAULT '[]'::jsonb NOT NULL,
  visibility text DEFAULT 'visible' NOT NULL,
  hidden_at timestamp with time zone,
  sync_generation integer DEFAULT 0 NOT NULL,
  last_synced_at timestamp with time zone,
  next_sync_at timestamp with time zone DEFAULT now() NOT NULL,
  sync_slot double precision NOT NULL,
  consecutive_failures integer DEFAULT 0 NOT NULL,
  last_error_code text,
  CONSTRAINT apps_github_repo_id UNIQUE(github_repo_id),
  CONSTRAINT apps_counts CHECK (stars >= 0 and forks >= 0 and open_issues >= 0 and contributors >= 0 and commits >= 0),
  CONSTRAINT apps_config_status CHECK (config_status in ('idea', 'building', 'released', 'maintained', 'archived')),
  CONSTRAINT apps_config_links CHECK (jsonb_typeof(config_links) = 'array'),
  CONSTRAINT apps_visibility CHECK (visibility in ('visible', 'hidden')),
  CONSTRAINT apps_hidden_at CHECK ((visibility = 'hidden') = (hidden_at is not null)),
  CONSTRAINT apps_sync_slot CHECK (sync_slot >= 0 and sync_slot < 1),
  CONSTRAINT apps_consecutive_failures CHECK (consecutive_failures >= 0),
  CONSTRAINT apps_last_error_code CHECK (last_error_code in ('access_revoked', 'connection_error', 'github_unavailable', 'github_error', 'rate_limited', 'timeout', 'invalid_response', 'worker_stopped', 'internal_error'))
);

CREATE TABLE excluded_repositories (
  github_repo_id bigint PRIMARY KEY NOT NULL
);

CREATE TABLE github_connection (
  only_row boolean PRIMARY KEY DEFAULT true NOT NULL,
  installation_id bigint,
  account_id bigint,
  repository_selection text,
  permissions jsonb DEFAULT '{}'::jsonb NOT NULL,
  status text NOT NULL,
  CONSTRAINT github_connection_only_row CHECK (only_row),
  CONSTRAINT github_connection_selection CHECK (repository_selection in ('all', 'selected')),
  CONSTRAINT github_connection_permissions CHECK (jsonb_typeof(permissions) = 'object'),
  CONSTRAINT github_connection_status CHECK (status in ('not_installed', 'checking', 'connected', 'suspended', 'excess_permissions'))
);

CREATE TABLE granted_repositories (
  github_repo_id bigint PRIMARY KEY NOT NULL,
  full_name text NOT NULL,
  is_private boolean NOT NULL,
  is_fork boolean NOT NULL,
  is_archived boolean NOT NULL
);

CREATE TABLE http_validators (
  app_id uuid NOT NULL,
  resource text NOT NULL,
  etag text,
  last_modified timestamp with time zone,
  CONSTRAINT http_validators_pkey PRIMARY KEY(app_id,resource),
  CONSTRAINT http_validators_resource CHECK (resource ~ '^[a-z_]{1,40}$')
);

CREATE TABLE instance_state (
  only_row boolean PRIMARY KEY DEFAULT true NOT NULL,
  status text DEFAULT 'unconfigured' NOT NULL,
  data_generation integer DEFAULT 0 NOT NULL,
  last_deletion_id uuid,
  next_slot_number integer DEFAULT 0 NOT NULL,
  sync_interval_minutes integer DEFAULT 15 NOT NULL,
  include_forks boolean DEFAULT false NOT NULL,
  include_archived boolean DEFAULT true NOT NULL,
  CONSTRAINT instance_state_only_row CHECK (only_row),
  CONSTRAINT instance_state_status CHECK (status in ('unconfigured', 'onboarding', 'active')),
  CONSTRAINT instance_state_interval CHECK (sync_interval_minutes in (5, 10, 15)),
  CONSTRAINT instance_state_next_slot CHECK (next_slot_number >= 0)
);

CREATE TABLE owner_profile (
  only_row boolean PRIMARY KEY DEFAULT true NOT NULL,
  github_user_id bigint NOT NULL,
  login text NOT NULL,
  display_name text,
  avatar_url text,
  CONSTRAINT owner_profile_only_row CHECK (only_row)
);

CREATE TABLE rate_limit_state (
  resource text PRIMARY KEY NOT NULL,
  "limit" integer NOT NULL,
  used integer DEFAULT 0 NOT NULL,
  reset_at timestamp with time zone,
  blocked_until timestamp with time zone,
  scheduled_tokens double precision DEFAULT 0 NOT NULL,
  star_tokens double precision DEFAULT 0 NOT NULL,
  refilled_at timestamp with time zone DEFAULT now() NOT NULL,
  CONSTRAINT rate_limit_state_resource CHECK (resource in ('rest', 'graphql')),
  CONSTRAINT rate_limit_state_amounts CHECK ("limit" >= 0 and used >= 0 and scheduled_tokens >= 0 and star_tokens >= 0)
);

CREATE TABLE sessions (
  token_hash text PRIMARY KEY NOT NULL,
  created_at timestamp with time zone DEFAULT now() NOT NULL,
  last_seen_at timestamp with time zone DEFAULT now() NOT NULL,
  absolute_expires_at timestamp with time zone NOT NULL,
  CONSTRAINT sessions_token_hash CHECK (token_hash ~ '^[0-9a-f]{64}$')
);

CREATE TABLE sync_pauses (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
  kind text NOT NULL,
  started_at timestamp with time zone NOT NULL,
  ended_at timestamp with time zone,
  CONSTRAINT sync_pauses_kind CHECK (kind in ('worker_stop', 'outage', 'outage_partial', 'rate_limit')),
  CONSTRAINT sync_pauses_order CHECK (ended_at >= started_at)
);

CREATE TABLE sync_run_items (
  run_id uuid NOT NULL,
  app_id uuid NOT NULL,
  status text DEFAULT 'waiting' NOT NULL,
  error_code text,
  deferred_reason text,
  expected_at timestamp with time zone,
  duration_ms integer,
  CONSTRAINT sync_run_items_pkey PRIMARY KEY(run_id,app_id),
  CONSTRAINT sync_run_items_status CHECK (status in ('waiting', 'deferred', 'running', 'succeeded', 'failed')),
  CONSTRAINT sync_run_items_error_code CHECK (error_code in ('access_revoked', 'connection_error', 'github_unavailable', 'github_error', 'rate_limited', 'timeout', 'invalid_response', 'worker_stopped', 'internal_error')),
  CONSTRAINT sync_run_items_deferred_reason CHECK (deferred_reason in ('budget', 'rate_limit')),
  CONSTRAINT sync_run_items_duration CHECK (duration_ms >= 0)
);

CREATE TABLE sync_runs (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
  trigger text NOT NULL,
  scope text NOT NULL,
  status text DEFAULT 'queued' NOT NULL,
  total integer NOT NULL,
  succeeded integer DEFAULT 0 NOT NULL,
  failed integer DEFAULT 0 NOT NULL,
  started_at timestamp with time zone DEFAULT now() NOT NULL,
  finished_at timestamp with time zone,
  CONSTRAINT sync_runs_trigger CHECK (trigger in ('scheduled', 'manual', 'webhook', 'import')),
  CONSTRAINT sync_runs_scope CHECK (scope in ('all', 'app')),
  CONSTRAINT sync_runs_status CHECK (status in ('queued', 'running', 'completed', 'stopped')),
  CONSTRAINT sync_runs_counts CHECK (succeeded >= 0 and failed >= 0 and succeeded + failed <= total)
);

CREATE TABLE webhook_deliveries (
  delivery_id uuid PRIMARY KEY NOT NULL,
  event text NOT NULL,
  received_at timestamp with time zone DEFAULT now() NOT NULL,
  outcome text NOT NULL,
  CONSTRAINT webhook_deliveries_event CHECK (event ~ '^[a-z_]{1,40}$'),
  CONSTRAINT webhook_deliveries_outcome CHECK (outcome ~ '^[a-z_]{1,40}$')
);

CREATE TABLE worker_state (
  only_row boolean PRIMARY KEY DEFAULT true NOT NULL,
  started_at timestamp with time zone NOT NULL,
  seen_at timestamp with time zone NOT NULL,
  CONSTRAINT worker_state_only_row CHECK (only_row)
);

ALTER TABLE http_validators ADD CONSTRAINT http_validators_app_id_apps_id_fk FOREIGN KEY (app_id) REFERENCES apps(id) ON DELETE cascade ON UPDATE no action;
ALTER TABLE sync_run_items ADD CONSTRAINT sync_run_items_run_id_sync_runs_id_fk FOREIGN KEY (run_id) REFERENCES sync_runs(id) ON DELETE cascade ON UPDATE no action;
ALTER TABLE sync_run_items ADD CONSTRAINT sync_run_items_app_id_apps_id_fk FOREIGN KEY (app_id) REFERENCES apps(id) ON DELETE cascade ON UPDATE no action;
CREATE UNIQUE INDEX apps_full_name ON apps USING btree (lower(owner_login),lower(name));
CREATE INDEX apps_due ON apps USING btree (visibility,next_sync_at);
CREATE INDEX sync_pauses_started_at ON sync_pauses USING btree (started_at);
CREATE INDEX sync_run_items_app_id ON sync_run_items USING btree (app_id);
CREATE INDEX sync_runs_status_started_at ON sync_runs USING btree (status,started_at);

-- PostgreSQL keeps samples of each column in pg_statistic, also after the row is gone, so a purged name
-- would stay there (ADR-0007). Without samples there is nothing to keep. This covers every column with
-- text, so that nobody has to judge which text comes from outside, and every ID from GitHub, because it
-- names a repository or a person. Lowering it later is too late.
ALTER TABLE apps
  ALTER COLUMN github_repo_id SET STATISTICS 0,
  ALTER COLUMN owner_login SET STATISTICS 0,
  ALTER COLUMN name SET STATISTICS 0,
  ALTER COLUMN description SET STATISTICS 0,
  ALTER COLUMN topics SET STATISTICS 0,
  ALTER COLUMN licence SET STATISTICS 0,
  ALTER COLUMN homepage_url SET STATISTICS 0,
  ALTER COLUMN config_status SET STATISTICS 0,
  ALTER COLUMN config_links SET STATISTICS 0,
  ALTER COLUMN visibility SET STATISTICS 0,
  ALTER COLUMN last_error_code SET STATISTICS 0;
ALTER TABLE excluded_repositories
  ALTER COLUMN github_repo_id SET STATISTICS 0;
ALTER TABLE github_connection
  ALTER COLUMN installation_id SET STATISTICS 0,
  ALTER COLUMN account_id SET STATISTICS 0,
  ALTER COLUMN repository_selection SET STATISTICS 0,
  ALTER COLUMN permissions SET STATISTICS 0,
  ALTER COLUMN status SET STATISTICS 0;
ALTER TABLE granted_repositories
  ALTER COLUMN github_repo_id SET STATISTICS 0,
  ALTER COLUMN full_name SET STATISTICS 0;
ALTER TABLE http_validators
  ALTER COLUMN resource SET STATISTICS 0,
  ALTER COLUMN etag SET STATISTICS 0;
ALTER TABLE instance_state
  ALTER COLUMN status SET STATISTICS 0;
ALTER TABLE owner_profile
  ALTER COLUMN github_user_id SET STATISTICS 0,
  ALTER COLUMN login SET STATISTICS 0,
  ALTER COLUMN display_name SET STATISTICS 0,
  ALTER COLUMN avatar_url SET STATISTICS 0;
ALTER TABLE rate_limit_state
  ALTER COLUMN resource SET STATISTICS 0;
ALTER TABLE sessions
  ALTER COLUMN token_hash SET STATISTICS 0;
ALTER TABLE sync_pauses
  ALTER COLUMN kind SET STATISTICS 0;
ALTER TABLE sync_run_items
  ALTER COLUMN status SET STATISTICS 0,
  ALTER COLUMN error_code SET STATISTICS 0,
  ALTER COLUMN deferred_reason SET STATISTICS 0;
ALTER TABLE sync_runs
  ALTER COLUMN trigger SET STATISTICS 0,
  ALTER COLUMN scope SET STATISTICS 0,
  ALTER COLUMN status SET STATISTICS 0;
ALTER TABLE webhook_deliveries
  ALTER COLUMN delivery_id SET STATISTICS 0,
  ALTER COLUMN event SET STATISTICS 0,
  ALTER COLUMN outcome SET STATISTICS 0;
-- The index has samples of its own, because it holds expressions.
ALTER INDEX apps_full_name ALTER COLUMN 1 SET STATISTICS 0;
ALTER INDEX apps_full_name ALTER COLUMN 2 SET STATISTICS 0;

-- The one row that every deletion and every insert locks. It is never deleted.
INSERT INTO instance_state DEFAULT VALUES;

-- 0001_roles lets the runtime role read and write the rows of every new table. These two need less.
REVOKE INSERT, DELETE ON instance_state FROM devboard_app;
REVOKE UPDATE ON excluded_repositories FROM devboard_app;

-- pg-boss 12.43.0, schema version 49. This is the text of its `getConstructionPlans("pgboss")` without:
--   * BEGIN, COMMIT and its lock, because the migration runner has a transaction and a lock of its own;
--   * the partitions of `queue_stats`, one per day. Their names hold the date of the migration, and
--     DevBoard keeps no queue statistics (`persistQueueStats` is off).
-- The processes run with `migrate: false`. An upgrade of pg-boss that changes its schema version needs a
-- migration of its own, and the test fails until there is one.
CREATE SCHEMA pgboss;

CREATE TYPE pgboss.job_state AS ENUM (
  'created',
  'retry',
  'active',
  'completed',
  'cancelled',
  'failed'
);

CREATE FUNCTION pgboss.job_now()
RETURNS timestamp with time zone AS
$$
  SELECT pg_catalog.now();
$$
LANGUAGE sql STABLE;

CREATE TABLE pgboss.version (
  version int primary key,
  cron_on timestamp with time zone,
  bam_on timestamp with time zone,
  flow_on timestamp with time zone,
  reindex_on timestamp with time zone,
  monitor_backoff_on timestamp with time zone
);

CREATE TABLE pgboss.queue (
  name text NOT NULL,
  policy text NOT NULL,
  retry_limit int NOT NULL,
  retry_delay int NOT NULL,
  retry_backoff bool NOT NULL,
  retry_delay_max int,
  expire_seconds int NOT NULL,
  retention_seconds int NOT NULL,
  deletion_seconds int NOT NULL,
  dead_letter text REFERENCES pgboss.queue (name) CHECK (dead_letter IS DISTINCT FROM name),
  partition bool NOT NULL,
  table_name text NOT NULL,
  deferred_count int NOT NULL default 0,
  blocked_count int NOT NULL default 0,
  queued_count int NOT NULL default 0,
  ready_count int NOT NULL default 0,
  warning_queued int NOT NULL default 0,
  active_count int NOT NULL default 0,
  failed_count int NOT NULL default 0,
  total_count int NOT NULL default 0,
  retained_count int,
  retained_on timestamp with time zone,
  created_delta int NOT NULL default 0,
  completed_delta int NOT NULL default 0,
  failed_delta int NOT NULL default 0,
  delta_on timestamp with time zone,
  delta_seconds int,
  wait_bins int[],
  run_bins int[],
  ready_oldest_seconds int,
  ready_history int[] NOT NULL default '{}',
  heartbeat_seconds int,
  notify bool NOT NULL DEFAULT false,
  paused_on timestamp with time zone,
  singletons_active text[],
  monitor_claim_on timestamp with time zone,
  monitor_on timestamp with time zone,
  maintain_on timestamp with time zone,
  created_on timestamp with time zone not null default now(),
  updated_on timestamp with time zone not null default now(),
  PRIMARY KEY (name)
);

CREATE TABLE pgboss.schedule (
  name text REFERENCES pgboss.queue ON DELETE CASCADE,
  key text not null DEFAULT '',
  kind text not null DEFAULT 'cron' CHECK (kind IN ('cron', 'rrule')),
  cron text not null,
  timezone text DEFAULT 'UTC',
  data jsonb,
  options jsonb,
  created_on timestamp with time zone not null default now(),
  updated_on timestamp with time zone not null default now(),
  last_job_id uuid,
  sent_on timestamp with time zone,
  PRIMARY KEY (name, key)
);

CREATE TABLE pgboss.subscription (
  event text not null,
  name text not null REFERENCES pgboss.queue ON DELETE CASCADE,
  created_on timestamp with time zone not null default now(),
  updated_on timestamp with time zone not null default now(),
  PRIMARY KEY(event, name)
);

CREATE TABLE pgboss.bam (
  id uuid PRIMARY KEY default gen_random_uuid(),
  name text NOT NULL,
  version int NOT NULL,
  status text NOT NULL DEFAULT 'pending',
  queue text,
  table_name text NOT NULL,
  command text NOT NULL,
  error text,
  created_on timestamp with time zone NOT NULL DEFAULT clock_timestamp(),
  started_on timestamp with time zone,
  completed_on timestamp with time zone
);

CREATE FUNCTION pgboss.job_table_format(command text, table_name text)
RETURNS text AS
$$
  SELECT format(
    regexp_replace(
      regexp_replace(command, '\.job\y', '.%1$I', 'g'),
      '\yjob_i(\d+)', '%1$s_i\1', 'g'
    ),
    table_name
  );
$$
LANGUAGE sql IMMUTABLE;

CREATE FUNCTION pgboss.job_table_run(command text, tbl_name text DEFAULT NULL, queue_name text DEFAULT NULL)
RETURNS VOID AS
$$
DECLARE
  tbl RECORD;
BEGIN
  IF queue_name IS NOT NULL THEN
    SELECT table_name INTO tbl_name FROM pgboss.queue WHERE name = queue_name;
  END IF;

  IF tbl_name IS NOT NULL THEN
    EXECUTE pgboss.job_table_format(command, tbl_name);
    RETURN;
  END IF;

  EXECUTE pgboss.job_table_format(command, 'job_common');

  FOR tbl IN SELECT table_name FROM pgboss.queue WHERE partition = true
  LOOP
    EXECUTE pgboss.job_table_format(command, tbl.table_name);
  END LOOP;
END;
$$
LANGUAGE plpgsql;

CREATE FUNCTION pgboss.job_table_run_async(command_name text, version int, command text, tbl_name text DEFAULT NULL, queue_name text DEFAULT NULL)
RETURNS VOID AS
$$
BEGIN
  IF queue_name IS NOT NULL THEN
    SELECT table_name INTO tbl_name FROM pgboss.queue WHERE name = queue_name;
  END IF;

  IF tbl_name IS NOT NULL THEN
    INSERT INTO pgboss.bam (name, version, status, queue, table_name, command)
    VALUES (
      command_name,
      version,
      'pending',
      queue_name,
      tbl_name,
      pgboss.job_table_format(command, tbl_name)
    );
    RETURN;
  END IF;

  INSERT INTO pgboss.bam (name, version, status, queue, table_name, command)
  SELECT
    command_name,
    version,
    'pending',
    NULL,
    'job_common',
    pgboss.job_table_format(command, 'job_common')
  UNION ALL
  SELECT
    command_name,
    version,
    'pending',
    queue.name,
    queue.table_name,
    pgboss.job_table_format(command, queue.table_name)
  FROM pgboss.queue
  WHERE partition = true;
END;
$$
LANGUAGE plpgsql;

CREATE TABLE pgboss.job (
  id uuid not null default gen_random_uuid(),
  name text not null,
  priority integer not null default(0),
  data jsonb,
  state pgboss.job_state not null default 'created',
  retry_limit integer not null default 2,
  retry_count integer not null default 0,
  retry_delay integer not null default 0,
  retry_backoff boolean not null default false,
  retry_delay_max integer,
  expire_seconds int not null default 900,
  deletion_seconds int not null default 604800,
  singleton_key text,
  singleton_on timestamp without time zone,
  group_id text,
  group_tier text,
  start_after timestamp with time zone not null default now(),
  created_on timestamp with time zone not null default now(),
  started_on timestamp with time zone,
  completed_on timestamp with time zone,
  keep_until timestamp with time zone NOT NULL default now() + interval '1209600',
  output jsonb,
  dead_letter text,
  policy text,
  heartbeat_on timestamp with time zone,
  heartbeat_seconds int,
  blocked boolean not null default false,
  blocking boolean not null default false,
  pending_dependencies int not null default 0,
  source_name text,
  source_id uuid,
  source_created_on timestamp with time zone,
  source_retry_count int,
  source_output jsonb,
  source_root_id uuid,
  trace_context jsonb,
  upsert_by_key bool
) PARTITION BY LIST (name);
ALTER TABLE pgboss.job ADD PRIMARY KEY (name, id);

CREATE TABLE pgboss.job_common (LIKE pgboss.job INCLUDING GENERATED INCLUDING DEFAULTS);

SELECT pgboss.job_table_run($cmd$ALTER TABLE pgboss.job ADD PRIMARY KEY (name, id)$cmd$, 'job_common');
SELECT pgboss.job_table_run($cmd$ALTER TABLE pgboss.job ADD CONSTRAINT q_fkey FOREIGN KEY (name) REFERENCES pgboss.queue (name) ON DELETE RESTRICT DEFERRABLE INITIALLY DEFERRED$cmd$, 'job_common');
SELECT pgboss.job_table_run($cmd$ALTER TABLE pgboss.job ADD CONSTRAINT dlq_fkey FOREIGN KEY (dead_letter) REFERENCES pgboss.queue (name) ON DELETE RESTRICT DEFERRABLE INITIALLY DEFERRED$cmd$, 'job_common');
SELECT pgboss.job_table_run($cmd$CREATE UNIQUE INDEX job_i1 ON pgboss.job (name, COALESCE(singleton_key, '')) WHERE state = 'created' AND policy = 'short'$cmd$, 'job_common');
SELECT pgboss.job_table_run($cmd$CREATE UNIQUE INDEX job_i2 ON pgboss.job (name, COALESCE(singleton_key, '')) WHERE state = 'active' AND policy = 'singleton'$cmd$, 'job_common');
SELECT pgboss.job_table_run($cmd$CREATE UNIQUE INDEX job_i3 ON pgboss.job (name, state, COALESCE(singleton_key, '')) WHERE state <= 'active' AND policy = 'stately'$cmd$, 'job_common');
SELECT pgboss.job_table_run($cmd$CREATE UNIQUE INDEX job_i6 ON pgboss.job (name, COALESCE(singleton_key, '')) WHERE state <= 'active' AND policy = 'exclusive'$cmd$, 'job_common');
SELECT pgboss.job_table_run($cmd$CREATE UNIQUE INDEX job_i8 ON pgboss.job (name, singleton_key) WHERE state IN ('active', 'retry', 'failed') AND policy = 'key_strict_fifo'$cmd$, 'job_common');
SELECT pgboss.job_table_run($cmd$CREATE INDEX job_i10 ON pgboss.job (name, singleton_key, state DESC, created_on, id) INCLUDE (start_after) WHERE state < 'active' AND NOT blocked AND policy = 'key_strict_fifo'$cmd$, 'job_common');
SELECT pgboss.job_table_run($cmd$ALTER TABLE pgboss.job ADD CONSTRAINT job_key_strict_fifo_singleton_key_check CHECK (NOT (policy = 'key_strict_fifo' AND singleton_key IS NULL))$cmd$, 'job_common');
SELECT pgboss.job_table_run($cmd$CREATE UNIQUE INDEX job_i4 ON pgboss.job (name, singleton_on, COALESCE(singleton_key, '')) WHERE state <> 'cancelled' AND singleton_on IS NOT NULL$cmd$, 'job_common');
SELECT pgboss.job_table_run($cmd$CREATE INDEX job_i11 ON pgboss.job (name, priority DESC, created_on, start_after) WHERE state < 'active' AND NOT blocked$cmd$, 'job_common');
SELECT pgboss.job_table_run($cmd$CREATE INDEX job_i7 ON pgboss.job (name, group_id) WHERE state = 'active' AND group_id IS NOT NULL$cmd$, 'job_common');
SELECT pgboss.job_table_run($cmd$CREATE INDEX job_i9 ON pgboss.job (name, id) WHERE blocking AND state = 'completed'$cmd$, 'job_common');
SELECT pgboss.job_table_run($cmd$CREATE INDEX job_i12 ON pgboss.job (source_root_id) WHERE source_root_id IS NOT NULL$cmd$, 'job_common');
SELECT pgboss.job_table_run($cmd$CREATE UNIQUE INDEX job_i13 ON pgboss.job (name, singleton_key) WHERE state = 'created' AND upsert_by_key$cmd$, 'job_common');
SELECT pgboss.job_table_run($cmd$CREATE INDEX job_i14 ON pgboss.job (name, state, blocked, start_after) WHERE state IN ('created', 'retry', 'active', 'failed')$cmd$, 'job_common');
SELECT pgboss.job_table_run($cmd$CREATE INDEX job_i15 ON pgboss.job (name, created_on)$cmd$, 'job_common');
SELECT pgboss.job_table_run($cmd$CREATE INDEX job_i16 ON pgboss.job (name, completed_on) WHERE completed_on IS NOT NULL$cmd$, 'job_common');
SELECT pgboss.job_table_run($cmd$CREATE INDEX job_i17 ON pgboss.job (name, singleton_key, created_on) WHERE state < 'active' AND singleton_key IS NOT NULL$cmd$, 'job_common');
SELECT pgboss.job_table_run($cmd$CREATE INDEX job_i18 ON pgboss.job (name, group_id, priority DESC, created_on, start_after) WHERE state < 'active' AND NOT blocked AND group_id IS NOT NULL$cmd$, 'job_common');

ALTER TABLE pgboss.job ATTACH PARTITION pgboss.job_common DEFAULT;

CREATE TABLE pgboss.warning (
  id uuid PRIMARY KEY default gen_random_uuid(),
  type text NOT NULL,
  message text NOT NULL,
  data jsonb,
  created_on timestamp with time zone NOT NULL DEFAULT now()
);
CREATE INDEX warning_i1 ON pgboss.warning (created_on DESC);

CREATE TABLE pgboss.queue_stats (
  id uuid NOT NULL DEFAULT gen_random_uuid(),
  name text NOT NULL,
  deferred_count int NOT NULL DEFAULT 0,
  queued_count   int NOT NULL DEFAULT 0,
  ready_count    int NOT NULL DEFAULT 0,
  active_count   int NOT NULL DEFAULT 0,
  failed_count   int NOT NULL DEFAULT 0,
  total_count    int NOT NULL DEFAULT 0,
  created_delta   int,
  completed_delta int,
  failed_delta    int,
  delta_seconds   int,
  delta_on        timestamptz,
  wait_bins       int[],
  run_bins        int[],
  ready_oldest_seconds int,
  captured_on timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (id, captured_on)
) PARTITION BY RANGE (captured_on);
CREATE INDEX queue_stats_i1 ON pgboss.queue_stats (name, captured_on DESC) INCLUDE (deferred_count, queued_count, ready_count, active_count, failed_count, total_count);

CREATE TABLE pgboss.job_dependency (
  child_name text NOT NULL,
  child_id uuid NOT NULL,
  parent_name text NOT NULL,
  parent_id uuid NOT NULL,
  PRIMARY KEY (child_name, child_id, parent_name, parent_id)
);
CREATE INDEX IF NOT EXISTS job_dep_parent_idx ON pgboss.job_dependency (parent_name, parent_id);

CREATE TABLE pgboss.instance (
  id uuid PRIMARY KEY,
  name text,
  host text NOT NULL,
  pid int NOT NULL,
  version text NOT NULL,
  node_version text NOT NULL,
  application_name text,
  heartbeat_seconds int NOT NULL,
  supervise bool NOT NULL,
  schedule bool NOT NULL,
  migrate bool NOT NULL,
  persist_queue_stats bool NOT NULL,
  persist_warnings bool NOT NULL,
  pool_max int,
  pool_total int,
  pool_idle int,
  pool_waiting int,
  workers jsonb NOT NULL DEFAULT '[]'::jsonb,
  metrics jsonb,
  config jsonb NOT NULL DEFAULT '{}'::jsonb,
  crash_restarts int NOT NULL DEFAULT 0,
  crash_restarts_since timestamptz,
  started_on timestamptz NOT NULL DEFAULT now(),
  heartbeat_on timestamptz NOT NULL DEFAULT now(),
  stopped_on timestamptz
);

CREATE FUNCTION pgboss.create_queue(queue_name text, options jsonb)
RETURNS VOID AS
$$
DECLARE
  tablename varchar := CASE WHEN options->>'partition' = 'true'
                        THEN 'j' || encode(sha224(queue_name::bytea), 'hex')
                        ELSE 'job_common'
                        END;
  queue_created_on timestamptz;
BEGIN

  WITH q as (
    INSERT INTO pgboss.queue (
      name,
      policy,
      retry_limit,
      retry_delay,
      retry_backoff,
      retry_delay_max,
      expire_seconds,
      retention_seconds,
      deletion_seconds,
      warning_queued,
      dead_letter,
      partition,
      table_name,
      heartbeat_seconds,
      notify,
      created_on,
      updated_on
    )
    VALUES (
      queue_name,
      options->>'policy',
      COALESCE((options->>'retryLimit')::int, 2),
      COALESCE((options->>'retryDelay')::int, 0),
      COALESCE((options->>'retryBackoff')::bool, false),
      (options->>'retryDelayMax')::int,
      COALESCE((options->>'expireInSeconds')::int, 900),
      COALESCE((options->>'retentionSeconds')::int, 1209600),
      COALESCE((options->>'deleteAfterSeconds')::int, 604800),
      COALESCE((options->>'warningQueueSize')::int, 0),
      options->>'deadLetter',
      COALESCE((options->>'partition')::bool, false),
      tablename,
      (options->>'heartbeatSeconds')::int,
      COALESCE((options->>'notify')::bool, false),
      pgboss.job_now(),
      pgboss.job_now()
    )
    ON CONFLICT DO NOTHING
    RETURNING created_on
  )
  SELECT created_on into queue_created_on from q;

  IF queue_created_on IS NULL OR options->>'partition' IS DISTINCT FROM 'true' THEN
    RETURN;
  END IF;

  EXECUTE format('CREATE TABLE pgboss.%I (LIKE pgboss.job INCLUDING DEFAULTS)', tablename);

  EXECUTE pgboss.job_table_format($cmd$ALTER TABLE pgboss.job ADD PRIMARY KEY (name, id)$cmd$, tablename);
  EXECUTE pgboss.job_table_format($cmd$ALTER TABLE pgboss.job ADD CONSTRAINT q_fkey FOREIGN KEY (name) REFERENCES pgboss.queue (name) ON DELETE RESTRICT DEFERRABLE INITIALLY DEFERRED$cmd$, tablename);
  EXECUTE pgboss.job_table_format($cmd$ALTER TABLE pgboss.job ADD CONSTRAINT dlq_fkey FOREIGN KEY (dead_letter) REFERENCES pgboss.queue (name) ON DELETE RESTRICT DEFERRABLE INITIALLY DEFERRED$cmd$, tablename);

  EXECUTE pgboss.job_table_format($cmd$CREATE INDEX job_i11 ON pgboss.job (name, priority DESC, created_on, start_after) WHERE state < 'active' AND NOT blocked$cmd$, tablename);
  EXECUTE pgboss.job_table_format($cmd$CREATE UNIQUE INDEX job_i4 ON pgboss.job (name, singleton_on, COALESCE(singleton_key, '')) WHERE state <> 'cancelled' AND singleton_on IS NOT NULL$cmd$, tablename);
  EXECUTE pgboss.job_table_format($cmd$CREATE INDEX job_i7 ON pgboss.job (name, group_id) WHERE state = 'active' AND group_id IS NOT NULL$cmd$, tablename);
  EXECUTE pgboss.job_table_format($cmd$CREATE INDEX job_i9 ON pgboss.job (name, id) WHERE blocking AND state = 'completed'$cmd$, tablename);
  EXECUTE pgboss.job_table_format($cmd$CREATE INDEX job_i12 ON pgboss.job (source_root_id) WHERE source_root_id IS NOT NULL$cmd$, tablename);
  EXECUTE pgboss.job_table_format($cmd$CREATE UNIQUE INDEX job_i13 ON pgboss.job (name, singleton_key) WHERE state = 'created' AND upsert_by_key$cmd$, tablename);
  EXECUTE pgboss.job_table_format($cmd$CREATE INDEX job_i14 ON pgboss.job (name, state, blocked, start_after) WHERE state IN ('created', 'retry', 'active', 'failed')$cmd$, tablename);
  EXECUTE pgboss.job_table_format($cmd$CREATE INDEX job_i15 ON pgboss.job (name, created_on)$cmd$, tablename);
  EXECUTE pgboss.job_table_format($cmd$CREATE INDEX job_i16 ON pgboss.job (name, completed_on) WHERE completed_on IS NOT NULL$cmd$, tablename);
  EXECUTE pgboss.job_table_format($cmd$CREATE INDEX job_i17 ON pgboss.job (name, singleton_key, created_on) WHERE state < 'active' AND singleton_key IS NOT NULL$cmd$, tablename);
  EXECUTE pgboss.job_table_format($cmd$CREATE INDEX job_i18 ON pgboss.job (name, group_id, priority DESC, created_on, start_after) WHERE state < 'active' AND NOT blocked AND group_id IS NOT NULL$cmd$, tablename);

  IF options->>'policy' = 'short' THEN
    EXECUTE pgboss.job_table_format($cmd$CREATE UNIQUE INDEX job_i1 ON pgboss.job (name, COALESCE(singleton_key, '')) WHERE state = 'created' AND policy = 'short'$cmd$, tablename);
  ELSIF options->>'policy' = 'singleton' THEN
    EXECUTE pgboss.job_table_format($cmd$CREATE UNIQUE INDEX job_i2 ON pgboss.job (name, COALESCE(singleton_key, '')) WHERE state = 'active' AND policy = 'singleton'$cmd$, tablename);
  ELSIF options->>'policy' = 'stately' THEN
    EXECUTE pgboss.job_table_format($cmd$CREATE UNIQUE INDEX job_i3 ON pgboss.job (name, state, COALESCE(singleton_key, '')) WHERE state <= 'active' AND policy = 'stately'$cmd$, tablename);
  ELSIF options->>'policy' = 'exclusive' THEN
    EXECUTE pgboss.job_table_format($cmd$CREATE UNIQUE INDEX job_i6 ON pgboss.job (name, COALESCE(singleton_key, '')) WHERE state <= 'active' AND policy = 'exclusive'$cmd$, tablename);
  ELSIF options->>'policy' = 'key_strict_fifo' THEN
    EXECUTE pgboss.job_table_format($cmd$CREATE UNIQUE INDEX job_i8 ON pgboss.job (name, singleton_key) WHERE state IN ('active', 'retry', 'failed') AND policy = 'key_strict_fifo'$cmd$, tablename);
    EXECUTE pgboss.job_table_format($cmd$CREATE INDEX job_i10 ON pgboss.job (name, singleton_key, state DESC, created_on, id) INCLUDE (start_after) WHERE state < 'active' AND NOT blocked AND policy = 'key_strict_fifo'$cmd$, tablename);
    EXECUTE pgboss.job_table_format($cmd$ALTER TABLE pgboss.job ADD CONSTRAINT job_key_strict_fifo_singleton_key_check CHECK (NOT (policy = 'key_strict_fifo' AND singleton_key IS NULL))$cmd$, tablename);
  END IF;

  EXECUTE format('ALTER TABLE pgboss.%I ADD CONSTRAINT cjc CHECK (name=%L)', tablename, queue_name);
  EXECUTE format('ALTER TABLE pgboss.job ATTACH PARTITION pgboss.%I FOR VALUES IN (%L)', tablename, queue_name);
END;
$$
LANGUAGE plpgsql;

CREATE FUNCTION pgboss.delete_queue(queue_name text)
RETURNS VOID AS
$$
DECLARE
  v_table varchar;
  v_partition bool;
BEGIN

  SELECT table_name, partition
  FROM pgboss.queue
  WHERE name = queue_name
  INTO v_table, v_partition;

  IF v_partition THEN
    EXECUTE format('DROP TABLE IF EXISTS pgboss.%I', v_table);
  ELSE
    EXECUTE format('DELETE FROM pgboss.%I WHERE name = %L', v_table, queue_name);
  END IF;

  DELETE FROM pgboss.queue WHERE name = queue_name;
END;
$$
LANGUAGE plpgsql;
INSERT INTO pgboss.version(version) VALUES ('49');

-- What pg-boss uses with `migrate: false` and with warnings, statistics and registered instances off, and
-- no more. It needs the rights on `instance` because its maintenance cleans that table in any case;
-- `SELECT ... FOR UPDATE` asks for the right to update one column. The runtime role gets nothing on
-- `bam`, whose rows hold statements that pg-boss runs with the rights of the owner, and it cannot change
-- the schema version. It may not remove a queue or a schedule; a migration does that.
REVOKE EXECUTE ON ALL FUNCTIONS IN SCHEMA pgboss FROM PUBLIC;
GRANT USAGE ON SCHEMA pgboss TO devboard_app;
GRANT EXECUTE ON FUNCTION pgboss.job_now(), pgboss.create_queue(text, jsonb) TO devboard_app;
GRANT SELECT, INSERT, UPDATE, DELETE ON pgboss.job, pgboss.job_common TO devboard_app;
GRANT SELECT, INSERT, UPDATE ON pgboss.queue, pgboss.schedule TO devboard_app;
GRANT SELECT, UPDATE (cron_on, flow_on, monitor_backoff_on, reindex_on) ON pgboss.version TO devboard_app;
GRANT SELECT, DELETE ON pgboss.job_dependency TO devboard_app;
GRANT SELECT, DELETE, UPDATE (stopped_on) ON pgboss.instance TO devboard_app;
