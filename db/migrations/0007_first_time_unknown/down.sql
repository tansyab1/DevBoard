-- LOSES for which items nobody has looked yet. Without a badge both look the same.
UPDATE activity_items SET is_first_time = false WHERE is_first_time IS NULL;
ALTER TABLE activity_items
  ALTER COLUMN is_first_time SET DEFAULT false,
  ALTER COLUMN is_first_time SET NOT NULL;
