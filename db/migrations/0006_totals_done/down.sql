-- LOSES which days are finished, but no total. After a new up, `maintenance` marks these days again and never
-- lowers a total that is stored, because the raw events of older days are gone.
DELETE FROM usage_daily_stats WHERE metric = 'totals_done';
ALTER TABLE usage_daily_stats
  DROP CONSTRAINT usage_daily_stats_metric,
  ADD CONSTRAINT usage_daily_stats_metric CHECK (metric in ('freshness_checks', 'freshness_passed', 'freshness_passed_raw', 'freshness_checks_in_limit', 'freshness_healthy_passed', 'sync_completed_scheduled', 'sync_completed_manual', 'sync_completed_webhook', 'sync_completed_import', 'sync_failed_scheduled', 'sync_failed_manual', 'sync_failed_webhook', 'sync_failed_import', 'budget_share_peak'));
