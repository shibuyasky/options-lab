-- Run as the migration owner after 003_snaptrade_readonly.sql.
BEGIN;
SET LOCAL search_path = pg_catalog, public;
SET LOCAL client_min_messages = warning;
SELECT pg_advisory_xact_lock(352001, 10);

CREATE TABLE IF NOT EXISTS public.wheel_transactions (
  tenant_id uuid NOT NULL REFERENCES public.users(id),
  account_id text NOT NULL,
  source_id text NOT NULL,
  event jsonb NOT NULL CHECK (jsonb_typeof(event) = 'object'),
  PRIMARY KEY (tenant_id, account_id, source_id)
);

CREATE TABLE IF NOT EXISTS public.wheel_ledger (
  tenant_id uuid NOT NULL REFERENCES public.users(id),
  account_id text NOT NULL,
  cycle_id text NOT NULL,
  ticker text NOT NULL CHECK (ticker ~ '^[A-Z][A-Z0-9.\-]{0,14}$'),
  currency text NOT NULL CHECK (currency ~ '^[A-Z]{3}$'),
  status text NOT NULL CHECK (status IN ('put_open', 'shares_held', 'call_open', 'put_expired', 'put_closed', 'called_away')),
  started_at timestamptz NOT NULL,
  closed_at timestamptz CHECK (closed_at >= started_at),
  shares bigint NOT NULL CHECK (shares >= 0),
  share_cost numeric NOT NULL CHECK (share_cost >= 0),
  capital numeric NOT NULL CHECK (capital > 0),
  net_premium numeric NOT NULL,
  rolled_contracts bigint NOT NULL CHECK (rolled_contracts >= 0),
  open_options jsonb NOT NULL CHECK (jsonb_typeof(open_options) = 'array'),
  tracked boolean NOT NULL DEFAULT true,
  reconciled boolean NOT NULL DEFAULT true,
  reconciled_at timestamptz NOT NULL DEFAULT statement_timestamp(),
  PRIMARY KEY (tenant_id, account_id, cycle_id),
  CHECK ((closed_at IS NULL) = (status IN ('put_open', 'shares_held', 'call_open')))
);

DO $$
DECLARE relation text;
BEGIN
  FOREACH relation IN ARRAY ARRAY['wheel_transactions', 'wheel_ledger'] LOOP
    EXECUTE format('ALTER TABLE public.%I ENABLE ROW LEVEL SECURITY', relation);
    EXECUTE format('ALTER TABLE public.%I FORCE ROW LEVEL SECURITY', relation);
    EXECUTE format('DROP POLICY IF EXISTS tenant ON public.%I', relation);
    EXECUTE format('CREATE POLICY tenant ON public.%I TO options_lab_runtime
      USING (tenant_id = (SELECT auth_api.current_tenant()))
      WITH CHECK (tenant_id = (SELECT auth_api.current_tenant()))', relation);
  END LOOP;
END $$;

REVOKE ALL ON public.wheel_transactions, public.wheel_ledger FROM PUBLIC, options_lab_runtime, options_lab_auth;
GRANT USAGE ON SCHEMA public TO options_lab_runtime;
GRANT SELECT, INSERT, UPDATE ON public.wheel_transactions, public.wheel_ledger TO options_lab_runtime;

COMMIT;
