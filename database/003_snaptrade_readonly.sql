-- Run as neondb_owner (or the migration owner) on the database selected by
-- Vercel Preview APP_DATABASE_URL. DATABASE_URL is not used by the app pool.
-- Requires database/001.sql and database/runtime-role.sql first.
-- Reruns preserve existing rows and recreate the active-session policies.
BEGIN;
SET LOCAL search_path = pg_catalog, public;
SET LOCAL client_min_messages = warning;
SELECT pg_advisory_xact_lock(352001, 10);
CREATE TABLE IF NOT EXISTS public.broker_users (
 tenant_id uuid PRIMARY KEY REFERENCES public.users(id),user_id text UNIQUE NOT NULL,secret jsonb NOT NULL
);
CREATE TABLE IF NOT EXISTS public.broker_portfolios (
 tenant_id uuid NOT NULL REFERENCES public.users(id),account_id text NOT NULL,
 account jsonb NOT NULL,balances jsonb NOT NULL,positions jsonb NOT NULL,
 synced_at timestamptz NOT NULL DEFAULT statement_timestamp(),PRIMARY KEY(tenant_id,account_id)
);
CREATE TABLE IF NOT EXISTS public.broker_authorizations (
 tenant_id uuid NOT NULL REFERENCES public.users(id), authorization_id text NOT NULL,
 "authorization" jsonb NOT NULL,PRIMARY KEY(tenant_id,authorization_id)
);
DO $$ DECLARE t text; BEGIN
 FOREACH t IN ARRAY ARRAY['broker_users','broker_portfolios','broker_authorizations'] LOOP
 EXECUTE format('ALTER TABLE public.%I ENABLE ROW LEVEL SECURITY',t);
 EXECUTE format('ALTER TABLE public.%I FORCE ROW LEVEL SECURITY',t);
 EXECUTE format('DROP POLICY IF EXISTS tenant ON public.%I',t);
 EXECUTE format('CREATE POLICY tenant ON public.%I TO options_lab_runtime USING (tenant_id = (SELECT auth_api.current_tenant())) WITH CHECK (tenant_id = (SELECT auth_api.current_tenant()))',t);
 END LOOP;
END $$;
REVOKE ALL ON broker_users,broker_portfolios,broker_authorizations FROM PUBLIC, options_lab_auth, options_lab_runtime;
GRANT SELECT,INSERT,UPDATE,DELETE ON broker_users,broker_portfolios,broker_authorizations TO options_lab_runtime;

-- Undo the default grants from historical 003 for objects created by this owner.
ALTER DEFAULT PRIVILEGES IN SCHEMA public
  REVOKE SELECT, INSERT, UPDATE, DELETE ON TABLES FROM options_lab_auth, options_lab_runtime;
ALTER DEFAULT PRIVILEGES IN SCHEMA public
  REVOKE USAGE, SELECT ON SEQUENCES FROM options_lab_auth, options_lab_runtime;

COMMIT;
