-- A finished day has a row `totals_done` (RF-2, architecture section 6). Only the list of allowed names changes,
-- and no row. The table is locked until the commit, while PostgreSQL checks its rows: at most 15 for each day
-- of 13 months. Only `worker` uses it.
ALTER TABLE usage_daily_stats
  DROP CONSTRAINT usage_daily_stats_metric,
  ADD CONSTRAINT usage_daily_stats_metric CHECK (metric in ('freshness_checks', 'freshness_passed', 'freshness_passed_raw', 'freshness_checks_in_limit', 'freshness_healthy_passed', 'sync_completed_scheduled', 'sync_completed_manual', 'sync_completed_webhook', 'sync_completed_import', 'sync_failed_scheduled', 'sync_failed_manual', 'sync_failed_webhook', 'sync_failed_import', 'budget_share_peak', 'totals_done'));
