-- Empty: nobody has looked yet whether the author is a first-time contributor (R-027). Until now that was stored
-- like "no", so every "no" becomes empty and `app-enrich` looks it up. The table is locked until the commit: 1.6
-- seconds with 200,000 items.
ALTER TABLE activity_items
  ALTER COLUMN is_first_time DROP DEFAULT,
  ALTER COLUMN is_first_time DROP NOT NULL;
UPDATE activity_items SET is_first_time = NULL WHERE NOT is_first_time;
