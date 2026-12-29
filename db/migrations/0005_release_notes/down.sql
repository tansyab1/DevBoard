-- LOSES both values. After a new up, nothing says which version made the stored notes or why notes are
-- missing, until they are rendered or stored again. The check goes with its column.

ALTER TABLE releases
  DROP COLUMN renderer_version,
  DROP COLUMN warning_code;
