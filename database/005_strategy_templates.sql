-- Run as the migration owner after database/runtime-role.sql.
BEGIN;
SET LOCAL search_path = pg_catalog, public;
SET LOCAL client_min_messages = warning;
SELECT pg_advisory_xact_lock(352001, 10);

CREATE TABLE IF NOT EXISTS public.strategy_templates (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid REFERENCES public.users(id),
  core_key text UNIQUE,
  name text NOT NULL CHECK (char_length(btrim(name)) BETWEEN 1 AND 100),
  min_dte integer NOT NULL CHECK (min_dte >= 0),
  max_dte integer NOT NULL CHECK (max_dte >= min_dte),
  target_delta double precision CHECK (target_delta BETWEEN 0 AND 1),
  target_otm_pct double precision CHECK (target_otm_pct BETWEEN 0 AND 100),
  min_annualized_yield_pct double precision NOT NULL
    CHECK (min_annualized_yield_pct >= 0 AND min_annualized_yield_pct < 'Infinity'),
  max_assignment_risk_pct double precision NOT NULL CHECK (max_assignment_risk_pct BETWEEN 0 AND 100),
  ticker_allowlist text[] NOT NULL DEFAULT '{}',
  ticker_denylist text[] NOT NULL DEFAULT '{}',
  created_at timestamptz NOT NULL DEFAULT statement_timestamp(),
  updated_at timestamptz NOT NULL DEFAULT statement_timestamp(),
  CHECK ((user_id IS NULL) <> (core_key IS NULL)),
  CHECK (target_delta IS NOT NULL OR target_otm_pct IS NOT NULL),
  CHECK (NOT (ticker_allowlist && ticker_denylist))
);

CREATE INDEX IF NOT EXISTS strategy_templates_user_id_idx ON public.strategy_templates (user_id);

-- The owner can seed on each run, including when the table already forces RLS.
ALTER TABLE public.strategy_templates NO FORCE ROW LEVEL SECURITY;
INSERT INTO public.strategy_templates
  (core_key, name, min_dte, max_dte, target_delta, target_otm_pct,
   min_annualized_yield_pct, max_assignment_risk_pct)
VALUES
  ('time-efficiency', 'Time Efficiency', 7, 30, 0.30, NULL, 10, 35),
  ('capital-protection', 'Capital Protection', 14, 45, 0.15, 5, 5, 20),
  ('maximum-income', 'Maximum Income', 14, 45, 0.40, NULL, 20, 45),
  ('wheel', 'Wheel Strategy', 21, 45, 0.30, NULL, 10, 35),
  ('portfolio-recovery', 'Portfolio Recovery', 21, 60, 0.20, 5, 8, 25)
ON CONFLICT (core_key) DO NOTHING;

ALTER TABLE public.strategy_templates ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.strategy_templates FORCE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS strategy_templates_read ON public.strategy_templates;
CREATE POLICY strategy_templates_read ON public.strategy_templates FOR SELECT
  TO options_lab_runtime
  USING ((SELECT auth_api.current_tenant()) IS NOT NULL
    AND (user_id IS NULL OR user_id = (SELECT auth_api.current_tenant())));

DROP POLICY IF EXISTS strategy_templates_owner ON public.strategy_templates;
CREATE POLICY strategy_templates_owner ON public.strategy_templates FOR ALL
  TO options_lab_runtime
  USING (user_id = (SELECT auth_api.current_tenant()))
  WITH CHECK (user_id = (SELECT auth_api.current_tenant()));

REVOKE ALL ON public.strategy_templates FROM PUBLIC, options_lab_runtime, options_lab_auth;
GRANT USAGE ON SCHEMA public, auth_api TO options_lab_runtime;
REVOKE EXECUTE ON FUNCTION auth_api.current_tenant() FROM PUBLIC, options_lab_auth;
GRANT EXECUTE ON FUNCTION auth_api.current_tenant() TO options_lab_runtime;
GRANT SELECT ON public.strategy_templates TO options_lab_runtime;
GRANT INSERT, UPDATE, DELETE ON public.strategy_templates TO options_lab_runtime;

COMMIT;
