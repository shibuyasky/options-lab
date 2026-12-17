-- Phase 10 consolidated schema for a dedicated Options Lab database.
-- Run as the owner of the existing schema (or the database owner on a fresh database).
-- Provision options_lab_auth and options_lab_runtime as separate LOGIN roles first.
-- Covers 001, runtime-role.sql (002), and 003–008 with the 009 privilege restrictions.
BEGIN;
SET LOCAL search_path = pg_catalog, public;
SET LOCAL client_min_messages = warning;
SELECT pg_advisory_xact_lock(352001, 10);

DO $$
BEGIN
  IF (SELECT count(*) FROM pg_roles
      WHERE rolname IN ('options_lab_auth', 'options_lab_runtime')
        AND rolcanlogin AND NOT (rolsuper OR rolbypassrls OR rolcreaterole OR rolcreatedb OR rolreplication)) <> 2
    OR EXISTS (SELECT 1 FROM pg_auth_members m
      JOIN pg_roles r ON r.oid = m.member
      WHERE r.rolname IN ('options_lab_auth', 'options_lab_runtime'))
    OR EXISTS (SELECT 1 FROM pg_roles r
      WHERE r.rolname IN ('options_lab_auth', 'options_lab_runtime')
        AND (r.rolname = current_user
          OR r.oid IN (SELECT datdba FROM pg_database WHERE datname = current_database())
          OR r.oid IN (SELECT nspowner FROM pg_namespace WHERE nspname IN ('public', 'auth_api'))
          OR r.oid IN (SELECT relowner FROM pg_class WHERE relnamespace = 'public'::regnamespace)
          OR r.oid IN (SELECT proowner FROM pg_proc WHERE pronamespace = to_regnamespace('auth_api'))))
  THEN
    RAISE EXCEPTION 'Provision options_lab_auth and options_lab_runtime as unprivileged, nonowner LOGIN roles without role memberships before migrating';
  END IF;
END;
$$;

REVOKE CREATE ON SCHEMA public FROM PUBLIC, options_lab_auth, options_lab_runtime;
-- Undo the default grants from historical 003 for objects created by this owner.
ALTER DEFAULT PRIVILEGES IN SCHEMA public
  REVOKE SELECT, INSERT, UPDATE, DELETE ON TABLES FROM options_lab_auth, options_lab_runtime;
ALTER DEFAULT PRIVILEGES IN SCHEMA public
  REVOKE USAGE, SELECT ON SEQUENCES FROM options_lab_auth, options_lab_runtime;

-- 001: Base identity, accounts, strategy drafts, and audit tables.
CREATE TABLE IF NOT EXISTS public.users (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  issuer text NOT NULL,
  subject text NOT NULL,
  role text NOT NULL DEFAULT 'member' CHECK (role IN ('member', 'support', 'admin')),
  disabled boolean NOT NULL DEFAULT false,
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (issuer, subject)
);

CREATE TABLE IF NOT EXISTS public.sessions (
  token_hash text PRIMARY KEY,
  user_id uuid NOT NULL REFERENCES public.users(id),
  expires_at timestamptz NOT NULL,
  assurance text NOT NULL,
  authenticated_at timestamptz NOT NULL,
  revoked_at timestamptz
);

CREATE TABLE IF NOT EXISTS public.connections (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL REFERENCES public.users(id),
  provider text NOT NULL,
  state text NOT NULL CHECK (state IN ('pending', 'active', 'revoking', 'revoked', 'error')),
  credential_envelope jsonb,
  created_at timestamptz DEFAULT now(),
  UNIQUE (user_id, id)
);

CREATE TABLE IF NOT EXISTS public.accounts (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL REFERENCES public.users(id),
  connection_id uuid,
  external_id text,
  label text NOT NULL,
  mode text NOT NULL DEFAULT 'analysis' CHECK (mode IN ('paper', 'analysis', 'approval', 'auto')),
  paused boolean NOT NULL DEFAULT true,
  UNIQUE (user_id, id),
  FOREIGN KEY (user_id, connection_id) REFERENCES public.connections(user_id, id),
  UNIQUE (connection_id, external_id)
);

CREATE TABLE IF NOT EXISTS public.strategies (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL,
  account_id uuid NOT NULL,
  name text NOT NULL,
  paused boolean NOT NULL DEFAULT true,
  UNIQUE (user_id, id),
  FOREIGN KEY (user_id, account_id) REFERENCES public.accounts(user_id, id)
);

CREATE TABLE IF NOT EXISTS public.strategy_versions (
  user_id uuid NOT NULL,
  strategy_id uuid NOT NULL,
  version integer NOT NULL CHECK (version > 0),
  rules jsonb NOT NULL CHECK (jsonb_typeof(rules) = 'object'),
  created_at timestamptz DEFAULT now(),
  PRIMARY KEY (user_id, strategy_id, version),
  FOREIGN KEY (user_id, strategy_id) REFERENCES public.strategies(user_id, id)
);

CREATE TABLE IF NOT EXISTS public.snapshots (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL,
  account_id uuid NOT NULL,
  source text NOT NULL CHECK (source IN ('manual', 'broker', 'paper')),
  observed_at timestamptz NOT NULL,
  received_at timestamptz DEFAULT now(),
  equity numeric(24,8) NOT NULL,
  cash numeric(24,8) NOT NULL,
  realized_pnl numeric(24,8) NOT NULL,
  margin_debit numeric(24,8) NOT NULL CHECK (margin_debit >= 0),
  currency char(3) NOT NULL,
  FOREIGN KEY (user_id, account_id) REFERENCES public.accounts(user_id, id)
);

CREATE TABLE IF NOT EXISTS public.opportunities (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL,
  strategy_id uuid NOT NULL,
  version integer NOT NULL,
  ticket jsonb NOT NULL,
  expires_at timestamptz NOT NULL,
  UNIQUE (user_id, id),
  FOREIGN KEY (user_id, strategy_id, version) REFERENCES public.strategy_versions(user_id, strategy_id, version)
);

CREATE TABLE IF NOT EXISTS public.approvals (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL,
  opportunity_id uuid NOT NULL,
  decision text NOT NULL CHECK (decision IN ('approve', 'decline')),
  ticket_hash text NOT NULL,
  created_at timestamptz DEFAULT now(),
  UNIQUE (user_id, opportunity_id),
  FOREIGN KEY (user_id, opportunity_id) REFERENCES public.opportunities(user_id, id)
);

CREATE TABLE IF NOT EXISTS public.orders (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL,
  account_id uuid NOT NULL,
  idempotency_key text NOT NULL,
  ticket jsonb NOT NULL,
  state text NOT NULL CHECK (state IN ('reserved', 'submitted', 'unknown', 'partial', 'filled', 'cancelled', 'rejected')),
  UNIQUE (user_id, id),
  UNIQUE (user_id, idempotency_key),
  FOREIGN KEY (user_id, account_id) REFERENCES public.accounts(user_id, id)
);

CREATE TABLE IF NOT EXISTS public.executions (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL,
  order_id uuid NOT NULL,
  provider_fill_id text NOT NULL,
  quantity integer NOT NULL CHECK (quantity > 0),
  price numeric(24,8) NOT NULL CHECK (price >= 0),
  fee numeric(24,8) NOT NULL CHECK (fee >= 0),
  executed_at timestamptz NOT NULL,
  UNIQUE (user_id, order_id, provider_fill_id),
  FOREIGN KEY (user_id, order_id) REFERENCES public.orders(user_id, id)
);

CREATE TABLE IF NOT EXISTS public.journal (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL,
  account_id uuid NOT NULL,
  note text NOT NULL CHECK (length(note) <= 4000),
  created_at timestamptz DEFAULT now(),
  FOREIGN KEY (user_id, account_id) REFERENCES public.accounts(user_id, id)
);

CREATE TABLE IF NOT EXISTS public.audit (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  user_id uuid NOT NULL REFERENCES public.users(id),
  event text NOT NULL,
  details jsonb NOT NULL,
  created_at timestamptz DEFAULT now()
);

CREATE OR REPLACE FUNCTION public.deny_mutation() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  RAISE EXCEPTION 'append-only record';
END;
$$;

CREATE OR REPLACE TRIGGER audit_immutable BEFORE UPDATE OR DELETE ON public.audit
  FOR EACH ROW EXECUTE FUNCTION public.deny_mutation();
CREATE OR REPLACE TRIGGER versions_immutable BEFORE UPDATE OR DELETE ON public.strategy_versions
  FOR EACH ROW EXECUTE FUNCTION public.deny_mutation();
CREATE OR REPLACE TRIGGER approvals_immutable BEFORE UPDATE OR DELETE ON public.approvals
  FOR EACH ROW EXECUTE FUNCTION public.deny_mutation();
CREATE OR REPLACE TRIGGER executions_immutable BEFORE UPDATE OR DELETE ON public.executions
  FOR EACH ROW EXECUTE FUNCTION public.deny_mutation();
CREATE INDEX IF NOT EXISTS snapshots_lookup ON public.snapshots (user_id, account_id, observed_at DESC);
CREATE INDEX IF NOT EXISTS audit_lookup ON public.audit (user_id, created_at DESC);

-- 002 (runtime-role.sql): Session functions and tenant policies.
CREATE SCHEMA IF NOT EXISTS auth_api;

CREATE OR REPLACE FUNCTION auth_api.resolve_identity(p_issuer text, p_subject text)
RETURNS TABLE(id uuid, disabled boolean)
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog AS $$
BEGIN
  INSERT INTO public.users(issuer, subject) VALUES (p_issuer, p_subject)
  ON CONFLICT (issuer, subject) DO NOTHING;
  RETURN QUERY SELECT u.id, u.disabled FROM public.users u
    WHERE u.issuer = p_issuer AND u.subject = p_subject FOR SHARE;
END;
$$;

CREATE OR REPLACE FUNCTION auth_api.create_session(p_hash text, p_user uuid, p_assurance text, p_authenticated_at timestamptz)
RETURNS void LANGUAGE sql SECURITY DEFINER SET search_path = pg_catalog AS $$
  INSERT INTO public.sessions(token_hash, user_id, expires_at, assurance, authenticated_at)
  SELECT p_hash, u.id, statement_timestamp() + interval '8 hours', p_assurance, p_authenticated_at
    FROM public.users u WHERE u.id = p_user AND NOT u.disabled;
$$;

CREATE OR REPLACE FUNCTION auth_api.read_session(p_hash text)
RETURNS TABLE(id uuid, role text, assurance text)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog AS $$
  SELECT u.id, u.role, s.assurance
    FROM public.sessions s JOIN public.users u ON u.id = s.user_id
    WHERE s.token_hash = p_hash AND s.revoked_at IS NULL
      AND s.expires_at > statement_timestamp() AND NOT u.disabled;
$$;

CREATE OR REPLACE FUNCTION auth_api.revoke_session(p_hash text)
RETURNS void LANGUAGE sql SECURITY DEFINER SET search_path = pg_catalog AS $$
  UPDATE public.sessions SET revoked_at = statement_timestamp()
    WHERE token_hash = p_hash AND revoked_at IS NULL;
$$;

CREATE OR REPLACE FUNCTION auth_api.current_tenant()
RETURNS uuid LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog AS $$
  SELECT id FROM auth_api.read_session(current_setting('app.session_hash', true));
$$;

DO $$
DECLARE relation text;
BEGIN
  FOREACH relation IN ARRAY ARRAY['connections', 'accounts', 'strategies', 'strategy_versions',
    'snapshots', 'opportunities', 'approvals', 'orders', 'executions', 'journal', 'audit'] LOOP
    EXECUTE format('ALTER TABLE public.%I ENABLE ROW LEVEL SECURITY', relation);
    EXECUTE format('ALTER TABLE public.%I FORCE ROW LEVEL SECURITY', relation);
    EXECUTE format('DROP POLICY IF EXISTS tenant ON public.%I', relation);
    EXECUTE format('CREATE POLICY tenant ON public.%I TO options_lab_runtime
      USING (user_id = (SELECT auth_api.current_tenant()))
      WITH CHECK (user_id = (SELECT auth_api.current_tenant()))', relation);
  END LOOP;
END;
$$;

-- 003: Read-only SnapTrade integration.
CREATE TABLE IF NOT EXISTS public.broker_users (
  tenant_id uuid PRIMARY KEY REFERENCES public.users(id),
  user_id text UNIQUE NOT NULL,
  secret jsonb NOT NULL
);

CREATE TABLE IF NOT EXISTS public.broker_portfolios (
  tenant_id uuid NOT NULL REFERENCES public.users(id),
  account_id text NOT NULL,
  account jsonb NOT NULL,
  balances jsonb NOT NULL,
  positions jsonb NOT NULL,
  synced_at timestamptz NOT NULL DEFAULT statement_timestamp(),
  PRIMARY KEY (tenant_id, account_id)
);

CREATE TABLE IF NOT EXISTS public.broker_authorizations (
  tenant_id uuid NOT NULL REFERENCES public.users(id),
  authorization_id text NOT NULL,
  "authorization" jsonb NOT NULL,
  PRIMARY KEY (tenant_id, authorization_id)
);

-- Repair databases where this table was created outside these migrations with an
-- authorization_data column. CREATE TABLE IF NOT EXISTS cannot correct that, and the
-- application reads "authorization".
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM information_schema.columns WHERE table_schema = 'public'
      AND table_name = 'broker_authorizations' AND column_name = 'authorization_data')
    AND NOT EXISTS (SELECT 1 FROM information_schema.columns WHERE table_schema = 'public'
      AND table_name = 'broker_authorizations' AND column_name = 'authorization') THEN
    ALTER TABLE public.broker_authorizations RENAME COLUMN authorization_data TO "authorization";
  END IF;
END;
$$;

DO $$
DECLARE relation text;
BEGIN
  FOREACH relation IN ARRAY ARRAY['broker_users', 'broker_portfolios', 'broker_authorizations'] LOOP
    EXECUTE format('ALTER TABLE public.%I ENABLE ROW LEVEL SECURITY', relation);
    EXECUTE format('ALTER TABLE public.%I FORCE ROW LEVEL SECURITY', relation);
    EXECUTE format('DROP POLICY IF EXISTS tenant ON public.%I', relation);
    EXECUTE format('CREATE POLICY tenant ON public.%I TO options_lab_runtime
      USING (tenant_id = (SELECT auth_api.current_tenant()))
      WITH CHECK (tenant_id = (SELECT auth_api.current_tenant()))', relation);
  END LOOP;
END;
$$;

-- 004: Portfolio analysis snapshots.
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

-- 005: Strategy templates and core seed data.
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

-- 006: Wheel ledger.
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

-- 007: Paper trade proposals and append-only proposal audit.
CREATE TABLE IF NOT EXISTS public.trade_proposals (
  id uuid NOT NULL DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES public.users(id),
  account_id text NOT NULL,
  ticket jsonb NOT NULL CHECK (jsonb_typeof(ticket) = 'object'),
  risk_checks jsonb NOT NULL CHECK (jsonb_typeof(risk_checks) = 'object'),
  status text NOT NULL DEFAULT 'draft' CHECK (status IN ('draft', 'approved', 'rejected', 'submitted')),
  confirmation_hash text CHECK (confirmation_hash ~ '^[0-9a-f]{64}$'),
  confirmation_expires_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT statement_timestamp(),
  updated_at timestamptz NOT NULL DEFAULT statement_timestamp(),
  approved_at timestamptz,
  rejected_at timestamptz,
  submitted_at timestamptz,
  submission_mode text CHECK (submission_mode = 'paper'),
  PRIMARY KEY (tenant_id, id),
  CHECK ((confirmation_hash IS NULL) = (confirmation_expires_at IS NULL)),
  CHECK (status IN ('draft', 'approved') OR confirmation_hash IS NULL),
  CHECK (status NOT IN ('approved', 'submitted') OR approved_at IS NOT NULL),
  CHECK (status <> 'draft' OR approved_at IS NULL),
  CHECK ((status = 'rejected') = (rejected_at IS NOT NULL)),
  CHECK ((status = 'submitted') = (submitted_at IS NOT NULL AND submission_mode IS NOT NULL)),
  CHECK ((submitted_at IS NULL) = (submission_mode IS NULL))
);

CREATE INDEX IF NOT EXISTS trade_proposals_tenant_created
  ON public.trade_proposals (tenant_id, created_at DESC, id);

CREATE TABLE IF NOT EXISTS public.trade_proposal_audit (
  id uuid NOT NULL DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL,
  proposal_id uuid NOT NULL,
  event text NOT NULL CHECK (event IN ('created', 'reviewed', 'blocked', 'approved', 'rejected', 'submitted')),
  details jsonb NOT NULL CHECK (jsonb_typeof(details) = 'object'),
  created_at timestamptz NOT NULL DEFAULT statement_timestamp(),
  PRIMARY KEY (tenant_id, proposal_id, id),
  FOREIGN KEY (tenant_id, proposal_id) REFERENCES public.trade_proposals(tenant_id, id)
);

CREATE INDEX IF NOT EXISTS trade_proposal_audit_tenant_created
  ON public.trade_proposal_audit (tenant_id, proposal_id, created_at DESC, id);

DROP TRIGGER IF EXISTS trade_proposal_audit_immutable ON public.trade_proposal_audit;
CREATE TRIGGER trade_proposal_audit_immutable BEFORE UPDATE OR DELETE ON public.trade_proposal_audit
  FOR EACH ROW EXECUTE FUNCTION public.deny_mutation();

DO $$
DECLARE relation text;
BEGIN
  FOREACH relation IN ARRAY ARRAY['trade_proposals', 'trade_proposal_audit'] LOOP
    EXECUTE format('ALTER TABLE public.%I ENABLE ROW LEVEL SECURITY', relation);
    EXECUTE format('ALTER TABLE public.%I FORCE ROW LEVEL SECURITY', relation);
    EXECUTE format('DROP POLICY IF EXISTS tenant ON public.%I', relation);
    EXECUTE format('CREATE POLICY tenant ON public.%I TO options_lab_runtime
      USING (tenant_id = (SELECT auth_api.current_tenant()))
      WITH CHECK (tenant_id = (SELECT auth_api.current_tenant()))', relation);
  END LOOP;
END $$;

-- 008: Alerts and journal expansion.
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

-- One background Covered Call alert per New York day, ticker and channel. Holds no tenant or portfolio data.
CREATE TABLE IF NOT EXISTS public.alert_dispatch_log (
  alert_day date NOT NULL,
  ticker text NOT NULL CHECK (ticker ~ '^[A-Z][A-Z0-9.-]{0,14}$'),
  channel text NOT NULL CHECK (channel IN ('email', 'push', 'webhook')),
  dispatched_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (alert_day, ticker, channel)
);

-- Preserve existing notes and allow standalone entries without a manual account.
ALTER TABLE public.journal
  ALTER COLUMN account_id DROP NOT NULL,
  ADD COLUMN IF NOT EXISTS ticker text CHECK (ticker ~ '^[A-Z][A-Z0-9.-]{0,14}$'),
  ADD COLUMN IF NOT EXISTS strategy text CHECK (length(strategy) BETWEEN 1 AND 80),
  ADD COLUMN IF NOT EXISTS traded_on date,
  ADD COLUMN IF NOT EXISTS tags varchar(32)[] NOT NULL DEFAULT '{}' CHECK (cardinality(tags) <= 12),
  ADD COLUMN IF NOT EXISTS updated_at timestamptz;

-- Keyset paging orders by created_at: backfill any legacy NULL (none expected; the column defaults to now()), then forbid it.
UPDATE public.journal SET created_at = now() WHERE created_at IS NULL;
ALTER TABLE public.journal ALTER COLUMN created_at SET NOT NULL;

CREATE INDEX IF NOT EXISTS journal_tenant_created
  ON public.journal (user_id, created_at DESC, id);

-- 009: Auto-tracked journal entries (paper submissions and synced broker fills) with Options Lab advice.
ALTER TABLE public.journal
  ADD COLUMN IF NOT EXISTS source text NOT NULL DEFAULT 'manual' CHECK (source IN ('manual', 'proposal', 'broker')),
  ADD COLUMN IF NOT EXISTS source_ref text CHECK (length(source_ref) BETWEEN 1 AND 300),
  ADD COLUMN IF NOT EXISTS trade_snapshot jsonb CHECK (trade_snapshot IS NULL OR jsonb_typeof(trade_snapshot) = 'object'),
  ADD COLUMN IF NOT EXISTS advice jsonb CHECK (advice IS NULL OR jsonb_typeof(advice) = 'object');
-- Auto rows always carry a source_ref and may start with an empty note; manual notes stay non-empty.
ALTER TABLE public.journal DROP CONSTRAINT IF EXISTS journal_source_shape;
ALTER TABLE public.journal ADD CONSTRAINT journal_source_shape CHECK (
  (source = 'manual') = (source_ref IS NULL) AND (source <> 'manual' OR length(btrim(note)) > 0)) NOT VALID;
-- Rows from before 009 took the column defaults (manual, no source_ref), so only a blank manual note can break the
-- shape: give it a visible placeholder rather than deleting it. Any other violation fails the migration and rolls back.
UPDATE public.journal SET note = '(empty note)' WHERE source = 'manual' AND length(btrim(note)) = 0;
ALTER TABLE public.journal VALIDATE CONSTRAINT journal_source_shape;
-- One journal row per tracked trade per tenant, so re-syncs and repeated submits never duplicate.
CREATE UNIQUE INDEX IF NOT EXISTS journal_source_ref_key
  ON public.journal (user_id, source_ref) WHERE source_ref IS NOT NULL;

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

-- Normalize privileges on app objects, including column grants left by previous runs.
DO $$
DECLARE
  relation text;
  columns text;
BEGIN
  FOREACH relation IN ARRAY ARRAY['users', 'sessions', 'connections', 'accounts', 'strategies',
    'strategy_versions', 'snapshots', 'opportunities', 'approvals', 'orders', 'executions', 'journal',
    'audit', 'broker_users', 'broker_portfolios', 'broker_authorizations', 'ai_portfolio_analyses',
    'strategy_templates', 'wheel_transactions', 'wheel_ledger', 'trade_proposals',
    'trade_proposal_audit', 'alert_rules', 'alert_history', 'alert_dispatch_log'] LOOP
    SELECT string_agg(quote_ident(attname), ', ' ORDER BY attnum) INTO columns
      FROM pg_attribute
      WHERE attrelid = format('public.%I', relation)::regclass AND attnum > 0 AND NOT attisdropped;
    EXECUTE format('REVOKE ALL ON TABLE public.%I FROM PUBLIC, options_lab_auth, options_lab_runtime', relation);
    EXECUTE format('REVOKE ALL (%s) ON TABLE public.%I FROM PUBLIC, options_lab_auth, options_lab_runtime',
      columns, relation);
  END LOOP;
END;
$$;

REVOKE ALL ON SEQUENCE public.audit_id_seq FROM PUBLIC, options_lab_auth, options_lab_runtime;
REVOKE ALL ON SCHEMA auth_api FROM PUBLIC, options_lab_auth, options_lab_runtime;
REVOKE ALL ON ALL FUNCTIONS IN SCHEMA auth_api FROM PUBLIC, options_lab_auth, options_lab_runtime;
GRANT USAGE ON SCHEMA public, auth_api TO options_lab_auth, options_lab_runtime;
GRANT EXECUTE ON FUNCTION auth_api.resolve_identity(text, text),
  auth_api.create_session(text, uuid, text, timestamptz), auth_api.read_session(text),
  auth_api.revoke_session(text) TO options_lab_auth;
GRANT EXECUTE ON FUNCTION auth_api.current_tenant() TO options_lab_runtime;

GRANT SELECT, INSERT ON public.accounts, public.strategies, public.strategy_versions,
  public.snapshots, public.audit TO options_lab_runtime;
GRANT UPDATE (paused) ON public.strategies TO options_lab_runtime;
GRANT SELECT (id, user_id, provider, state, created_at) ON public.connections TO options_lab_runtime;
GRANT SELECT ON public.opportunities, public.orders TO options_lab_runtime;
GRANT USAGE ON SEQUENCE public.audit_id_seq TO options_lab_runtime;

GRANT SELECT, INSERT, UPDATE, DELETE ON public.broker_users, public.broker_portfolios,
  public.broker_authorizations TO options_lab_runtime;
GRANT SELECT, INSERT ON public.ai_portfolio_analyses TO options_lab_runtime;
GRANT SELECT ON public.strategy_templates TO options_lab_runtime;
GRANT INSERT, UPDATE, DELETE ON public.strategy_templates TO options_lab_runtime;
GRANT SELECT, INSERT, UPDATE ON public.wheel_transactions, public.wheel_ledger TO options_lab_runtime;

GRANT SELECT ON public.trade_proposals, public.trade_proposal_audit TO options_lab_runtime;
GRANT INSERT (tenant_id, account_id, ticket, risk_checks) ON public.trade_proposals TO options_lab_runtime;
GRANT UPDATE (risk_checks, status, confirmation_hash, confirmation_expires_at, updated_at,
  approved_at, rejected_at, submitted_at, submission_mode) ON public.trade_proposals TO options_lab_runtime;
GRANT INSERT (tenant_id, proposal_id, event, details) ON public.trade_proposal_audit TO options_lab_runtime;

GRANT SELECT ON public.alert_rules, public.alert_history, public.journal TO options_lab_runtime;
GRANT INSERT (tenant_id, kind, ticker, expiration, days_before, option_type, strike, threshold_percent)
  ON public.alert_rules TO options_lab_runtime;
GRANT UPDATE (enabled, deleted_at) ON public.alert_rules TO options_lab_runtime;
GRANT INSERT (tenant_id, rule_id, days_to_expiration, spot) ON public.alert_history TO options_lab_runtime;
-- DELETE releases a claim when delivery fails, so the next run can retry.
GRANT SELECT, INSERT, DELETE ON public.alert_dispatch_log TO options_lab_runtime;
GRANT INSERT (user_id, account_id, note, ticker, strategy, traded_on, tags, source, source_ref, trade_snapshot, advice),
  UPDATE (account_id, note, ticker, strategy, traded_on, tags, updated_at, trade_snapshot, advice), DELETE
  ON public.journal TO options_lab_runtime;

COMMIT;
