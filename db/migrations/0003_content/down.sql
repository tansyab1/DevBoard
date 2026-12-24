-- LOSES ALL DATA of these tables. Take a backup first. A new sync brings back what comes from GitHub, but not
-- dismissals, daily snapshots, usage events and their totals.
--
-- The rights on the tables, their indexes and the entries in pg_statistic go with them.

DROP TABLE
  activity_items,
  app_contributors,
  github_users,
  inbox_dismissals,
  metric_snapshots,
  milestones,
  packages,
  releases,
  repo_documents,
  star_backfills,
  star_history_days,
  usage_daily_stats,
  usage_events;
