-- LOSES ALL DATA of these tables and every job. Take a backup first.
--
-- The rights on them, their indexes and the entries in pg_statistic go with them.

DROP SCHEMA pgboss CASCADE;

DROP TABLE
  apps,
  excluded_repositories,
  github_connection,
  granted_repositories,
  http_validators,
  instance_state,
  owner_profile,
  rate_limit_state,
  sessions,
  sync_pauses,
  sync_run_items,
  sync_runs,
  webhook_deliveries,
  worker_state;
