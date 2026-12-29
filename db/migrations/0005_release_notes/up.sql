-- The version of the pipeline that made the notes of a release, and the code of why they are missing
-- (E-2, architecture section 6). Types and check are those of repo_documents. Existing releases stay empty.

ALTER TABLE releases
  ADD COLUMN renderer_version integer,
  ADD COLUMN warning_code text,
  ADD CONSTRAINT releases_warning_code CHECK (warning_code ~ '^[a-z_]{1,40}$');

-- As every column with text (ADR-0007).
ALTER TABLE releases
  ALTER COLUMN warning_code SET STATISTICS 0;
