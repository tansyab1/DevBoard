-- Loses no data. `web` and `worker` cannot connect afterwards.
--
-- The role itself stays: it belongs to the whole server, another database may use it, and it holds the
-- password that the operator set.

REVOKE SELECT ON migrations.applied FROM devboard_app;
REVOKE USAGE ON SCHEMA migrations FROM devboard_app;

ALTER DEFAULT PRIVILEGES IN SCHEMA public REVOKE USAGE, SELECT ON SEQUENCES FROM devboard_app;
ALTER DEFAULT PRIVILEGES IN SCHEMA public REVOKE SELECT, INSERT, UPDATE, DELETE ON TABLES FROM devboard_app;
REVOKE USAGE ON SCHEMA public FROM devboard_app;

DO $$
BEGIN
  EXECUTE format('REVOKE CONNECT ON DATABASE %I FROM devboard_app', current_database());
  EXECUTE format('GRANT CONNECT, TEMPORARY ON DATABASE %I TO PUBLIC', current_database());
END
$$;
