-- Run as the migration owner after database/003_snaptrade_readonly.sql.
BEGIN;
SET LOCAL search_path = pg_catalog, public;
SET LOCAL client_min_messages = warning;
SELECT pg_advisory_xact_lock(352001, 10);

CREATE TABLE IF NOT EXISTS public.ai_portfolio_analyses (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES public.users(id),
  created_at timestamptz NOT NULL DEFAULT statement_timestamp(),
  metrics jsonb NOT NULL CHECK (jsonb_typeof(metrics) = 'object'),
  report jsonb NOT NULL CHECK (jsonb_typeof(report) = 'object')
);

CREATE INDEX IF NOT EXISTS ai_portfolio_analyses_tenant_created_idx
  ON public.ai_portfolio_analyses (tenant_id, created_at DESC);

ALTER TABLE public.ai_portfolio_analyses ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.ai_portfolio_analyses FORCE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS analysis_read ON public.ai_portfolio_analyses;
CREATE POLICY analysis_read ON public.ai_portfolio_analyses FOR SELECT
  TO options_lab_runtime
  USING (tenant_id = (SELECT auth_api.current_tenant()));

DROP POLICY IF EXISTS analysis_insert ON public.ai_portfolio_analyses;
CREATE POLICY analysis_insert ON public.ai_portfolio_analyses FOR INSERT
  TO options_lab_runtime WITH CHECK (tenant_id = (SELECT auth_api.current_tenant()));

REVOKE ALL ON public.ai_portfolio_analyses FROM PUBLIC, options_lab_runtime, options_lab_auth;
GRANT USAGE ON SCHEMA public, auth_api TO options_lab_runtime;
REVOKE EXECUTE ON FUNCTION auth_api.current_tenant() FROM PUBLIC, options_lab_auth;
GRANT EXECUTE ON FUNCTION auth_api.current_tenant() TO options_lab_runtime;
GRANT SELECT, INSERT ON public.ai_portfolio_analyses TO options_lab_runtime;

COMMIT;
