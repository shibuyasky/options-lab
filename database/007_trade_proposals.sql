-- Run as the migration owner after 003_snaptrade_readonly.sql.
BEGIN;
SET LOCAL search_path = pg_catalog, public;
SET LOCAL client_min_messages = warning;
SELECT pg_advisory_xact_lock(352001, 10);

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

REVOKE ALL ON public.trade_proposals, public.trade_proposal_audit FROM PUBLIC, options_lab_runtime, options_lab_auth;
GRANT USAGE ON SCHEMA public TO options_lab_runtime;
GRANT SELECT ON public.trade_proposals, public.trade_proposal_audit TO options_lab_runtime;
GRANT INSERT (tenant_id, account_id, ticket, risk_checks) ON public.trade_proposals TO options_lab_runtime;
GRANT UPDATE (risk_checks, status, confirmation_hash, confirmation_expires_at, updated_at,
  approved_at, rejected_at, submitted_at, submission_mode) ON public.trade_proposals TO options_lab_runtime;
GRANT INSERT (tenant_id, proposal_id, event, details) ON public.trade_proposal_audit TO options_lab_runtime;

COMMIT;
