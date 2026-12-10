-- Run as neondb_owner (or the migration owner) on the database selected by
-- Vercel Preview APP_DATABASE_URL. DATABASE_URL is not used by the app pool.
-- Requires database/001.sql and database/runtime-role.sql first.
-- Reruns preserve existing rows and recreate the active-session policies.
BEGIN;
CREATE TABLE IF NOT EXISTS broker_users (
 tenant_id uuid PRIMARY KEY REFERENCES users(id),user_id text UNIQUE NOT NULL,secret jsonb NOT NULL
);
CREATE TABLE IF NOT EXISTS broker_portfolios (
 tenant_id uuid NOT NULL REFERENCES users(id),account_id text NOT NULL,
 account jsonb NOT NULL,balances jsonb NOT NULL,positions jsonb NOT NULL,
 synced_at timestamptz NOT NULL DEFAULT statement_timestamp(),PRIMARY KEY(tenant_id,account_id)
);
CREATE TABLE IF NOT EXISTS broker_authorizations (
 tenant_id uuid NOT NULL REFERENCES users(id), authorization_id text NOT NULL,
 "authorization" jsonb NOT NULL,PRIMARY KEY(tenant_id,authorization_id)
);
DO $$ DECLARE t text; BEGIN
 FOREACH t IN ARRAY ARRAY['broker_users','broker_portfolios','broker_authorizations'] LOOP
 EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY',t);
 EXECUTE format('ALTER TABLE %I FORCE ROW LEVEL SECURITY',t);
 EXECUTE format('DROP POLICY IF EXISTS tenant ON %I',t);
 EXECUTE format('CREATE POLICY tenant ON %I TO options_lab_runtime USING (tenant_id = (SELECT auth_api.current_tenant())) WITH CHECK (tenant_id = (SELECT auth_api.current_tenant()))',t);
 END LOOP;
END $$;
REVOKE ALL ON broker_users,broker_portfolios FROM PUBLIC;
GRANT USAGE ON SCHEMA public,auth_api TO options_lab_runtime;
GRANT SELECT,INSERT,UPDATE,DELETE ON broker_users TO options_lab_runtime;
GRANT SELECT,INSERT,UPDATE,DELETE ON broker_portfolios TO options_lab_runtime;
REVOKE ALL ON broker_authorizations FROM PUBLIC;
GRANT SELECT,INSERT,UPDATE,DELETE ON broker_authorizations TO options_lab_runtime;
-- Explicit project-wide grants requested for both login roles.
-- Default privileges apply to future objects created by neondb_owner.
GRANT USAGE ON SCHEMA public TO options_lab_runtime, options_lab_auth;
GRANT SELECT, INSERT, UPDATE, DELETE ON ALL TABLES IN SCHEMA public
  TO options_lab_runtime, options_lab_auth;
GRANT USAGE, SELECT ON ALL SEQUENCES IN SCHEMA public
  TO options_lab_runtime, options_lab_auth;
ALTER DEFAULT PRIVILEGES FOR ROLE neondb_owner IN SCHEMA public
  GRANT SELECT, INSERT, UPDATE, DELETE ON TABLES
  TO options_lab_runtime, options_lab_auth;
ALTER DEFAULT PRIVILEGES FOR ROLE neondb_owner IN SCHEMA public
  GRANT USAGE, SELECT ON SEQUENCES
  TO options_lab_runtime, options_lab_auth;
COMMIT;
