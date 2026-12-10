-- Run as the migration owner after 001.sql and runtime-role.sql.
BEGIN;
SET LOCAL search_path = pg_catalog, public;
SET LOCAL client_min_messages = warning;
SELECT pg_advisory_xact_lock(352001, 10);

CREATE TABLE IF NOT EXISTS public.alert_rules (
  tenant_id uuid NOT NULL REFERENCES public.users(id),
  id uuid NOT NULL DEFAULT gen_random_uuid(),
  kind text NOT NULL CHECK (kind IN ('expiration', 'itm')),
  ticker text NOT NULL CHECK (ticker ~ '^[A-Z][A-Z0-9.-]{0,14}$'),
  expiration date NOT NULL,
  days_before integer CHECK (days_before BETWEEN 0 AND 365),
  option_type text CHECK (option_type IN ('CALL', 'PUT')),
  strike numeric CHECK (strike BETWEEN 0.01 AND 1000000),
  threshold_percent numeric CHECK (threshold_percent BETWEEN 0 AND 100),
  enabled boolean NOT NULL DEFAULT true,
  created_at timestamptz NOT NULL DEFAULT statement_timestamp(),
  deleted_at timestamptz,
  PRIMARY KEY (tenant_id, id),
  CHECK (deleted_at IS NULL OR NOT enabled),
  CHECK ((kind = 'expiration' AND days_before IS NOT NULL AND option_type IS NULL
          AND strike IS NULL AND threshold_percent IS NULL)
      OR (kind = 'itm' AND days_before IS NULL AND option_type IS NOT NULL
          AND strike IS NOT NULL AND threshold_percent IS NOT NULL))
);

CREATE TABLE IF NOT EXISTS public.alert_history (
  tenant_id uuid NOT NULL,
  rule_id uuid NOT NULL,
  triggered_at timestamptz NOT NULL DEFAULT statement_timestamp(),
  days_to_expiration integer NOT NULL CHECK (days_to_expiration >= 0),
  spot numeric CHECK (spot > 0 AND spot < 'Infinity'::numeric),
  PRIMARY KEY (tenant_id, rule_id),
  FOREIGN KEY (tenant_id, rule_id) REFERENCES public.alert_rules(tenant_id, id)
);

CREATE INDEX IF NOT EXISTS alert_rules_tenant_active
  ON public.alert_rules (tenant_id, created_at DESC, id) WHERE deleted_at IS NULL;
CREATE INDEX IF NOT EXISTS alert_history_tenant_triggered
  ON public.alert_history (tenant_id, triggered_at DESC, rule_id);

-- Preserve existing notes and allow standalone entries without a manual account.
ALTER TABLE public.journal
  ALTER COLUMN account_id DROP NOT NULL,
  ADD COLUMN IF NOT EXISTS ticker text CHECK (ticker ~ '^[A-Z][A-Z0-9.-]{0,14}$'),
  ADD COLUMN IF NOT EXISTS strategy text CHECK (length(strategy) BETWEEN 1 AND 80),
  ADD COLUMN IF NOT EXISTS traded_on date,
  ADD COLUMN IF NOT EXISTS tags varchar(32)[] NOT NULL DEFAULT '{}' CHECK (cardinality(tags) <= 12),
  ADD COLUMN IF NOT EXISTS updated_at timestamptz;

CREATE INDEX IF NOT EXISTS journal_tenant_created
  ON public.journal (user_id, created_at DESC, id);

DO $$
DECLARE
  relation text;
  owner_column text;
BEGIN
  FOREACH relation IN ARRAY ARRAY['alert_rules', 'alert_history', 'journal'] LOOP
    owner_column := CASE WHEN relation = 'journal' THEN 'user_id' ELSE 'tenant_id' END;
    EXECUTE format('ALTER TABLE public.%I ENABLE ROW LEVEL SECURITY', relation);
    EXECUTE format('ALTER TABLE public.%I FORCE ROW LEVEL SECURITY', relation);
    EXECUTE format('DROP POLICY IF EXISTS tenant ON public.%I', relation);
    EXECUTE format('CREATE POLICY tenant ON public.%I TO options_lab_runtime
      USING (%I = (SELECT auth_api.current_tenant()))
      WITH CHECK (%I = (SELECT auth_api.current_tenant()))', relation, owner_column, owner_column);
  END LOOP;
END $$;

REVOKE ALL ON public.alert_rules, public.alert_history, public.journal
  FROM PUBLIC, options_lab_runtime, options_lab_auth;
GRANT USAGE ON SCHEMA public TO options_lab_runtime;
GRANT SELECT ON public.alert_rules, public.alert_history, public.journal TO options_lab_runtime;
GRANT INSERT (tenant_id, kind, ticker, expiration, days_before, option_type, strike, threshold_percent)
  ON public.alert_rules TO options_lab_runtime;
GRANT UPDATE (enabled, deleted_at) ON public.alert_rules TO options_lab_runtime;
GRANT INSERT (tenant_id, rule_id, days_to_expiration, spot) ON public.alert_history TO options_lab_runtime;
GRANT INSERT (user_id, account_id, note, ticker, strategy, traded_on, tags),
  UPDATE (account_id, note, ticker, strategy, traded_on, tags, updated_at), DELETE
  ON public.journal TO options_lab_runtime;

COMMIT;
