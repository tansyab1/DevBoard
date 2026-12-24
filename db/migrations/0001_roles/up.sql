-- The runtime role of `web` and `worker`. It reads and writes rows and cannot change the schema (NR-024).
-- The owner role is the one that runs this file, from DATABASE_MIGRATION_URL.
--
-- The role gets no password here, because this file is public. The operator sets it once:
--   ALTER ROLE devboard_app LOGIN PASSWORD '…';

DO $$
BEGIN
  IF NOT EXISTS (SELECT FROM pg_roles WHERE rolname = 'devboard_app') THEN
    CREATE ROLE devboard_app NOLOGIN;
  END IF;
EXCEPTION
  -- A role belongs to the whole server, so a migration of another database may have just made it.
  WHEN duplicate_object OR unique_violation THEN NULL;
END
$$;

-- A role that existed before must not bring rights that undo the separation.
DO $$
BEGIN
  IF EXISTS (
    SELECT FROM pg_roles
    WHERE rolname = 'devboard_app'
      AND (rolsuper OR rolcreatedb OR rolcreaterole OR rolreplication OR rolbypassrls)
  ) OR EXISTS (
    SELECT FROM pg_auth_members WHERE member = 'devboard_app'::regrole
  ) OR current_user = 'devboard_app' THEN
    RAISE insufficient_privilege USING MESSAGE = 'devboard_app has more than data rights';
  END IF;
END
$$;

-- PostgreSQL lets every role connect and make temporary tables, unless this is taken away.
DO $$
BEGIN
  EXECUTE format('REVOKE ALL ON DATABASE %I FROM PUBLIC', current_database());
  EXECUTE format('GRANT CONNECT ON DATABASE %I TO devboard_app', current_database());
END
$$;
REVOKE CREATE ON SCHEMA public FROM PUBLIC;

-- Every table and sequence that the owner creates in this schema later.
GRANT USAGE ON SCHEMA public TO devboard_app;
ALTER DEFAULT PRIVILEGES IN SCHEMA public GRANT SELECT, INSERT, UPDATE, DELETE ON TABLES TO devboard_app;
ALTER DEFAULT PRIVILEGES IN SCHEMA public GRANT USAGE, SELECT ON SEQUENCES TO devboard_app;

-- `/readyz` reads which migrations have run.
GRANT USAGE ON SCHEMA migrations TO devboard_app;
GRANT SELECT ON migrations.applied TO devboard_app;
