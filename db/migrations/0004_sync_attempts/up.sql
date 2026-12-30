-- The last attempt and the last daily full pass of an app (RF-1, architecture section 6).

ALTER TABLE apps
  ADD COLUMN last_attempt_at timestamp with time zone,
  ADD COLUMN last_full_sync_at timestamp with time zone;

-- The last stored sync is the only attempt that is known. An app without one stays empty and goes first.
UPDATE apps SET last_attempt_at = last_synced_at WHERE last_synced_at IS NOT NULL;
