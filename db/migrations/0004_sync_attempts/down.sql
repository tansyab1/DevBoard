-- LOSES both times. After a new up, last_attempt_at starts again from last_synced_at, and every app gets a
-- full pass.

ALTER TABLE apps
  DROP COLUMN last_attempt_at,
  DROP COLUMN last_full_sync_at;
