-- Run as the migration owner. runtime-role.sql installs active-session policies.
BEGIN;
SET LOCAL search_path = pg_catalog, public;
SET LOCAL client_min_messages = warning;
SELECT pg_advisory_xact_lock(352001, 10);
CREATE TABLE IF NOT EXISTS public.users(id uuid PRIMARY KEY DEFAULT gen_random_uuid(), issuer text NOT NULL, subject text NOT NULL, role text NOT NULL DEFAULT 'member' CHECK(role IN ('member','support','admin')), disabled boolean NOT NULL DEFAULT false, created_at timestamptz NOT NULL DEFAULT now(), UNIQUE(issuer,subject));
CREATE TABLE IF NOT EXISTS public.sessions(token_hash text PRIMARY KEY, user_id uuid NOT NULL REFERENCES public.users(id), expires_at timestamptz NOT NULL, assurance text NOT NULL, authenticated_at timestamptz NOT NULL, revoked_at timestamptz);
CREATE TABLE IF NOT EXISTS public.connections(id uuid PRIMARY KEY DEFAULT gen_random_uuid(), user_id uuid NOT NULL REFERENCES public.users(id), provider text NOT NULL, state text NOT NULL CHECK(state IN ('pending','active','revoking','revoked','error')), credential_envelope jsonb, created_at timestamptz DEFAULT now(), UNIQUE(user_id,id));
CREATE TABLE IF NOT EXISTS public.accounts(id uuid PRIMARY KEY DEFAULT gen_random_uuid(), user_id uuid NOT NULL REFERENCES public.users(id), connection_id uuid, external_id text, label text NOT NULL, mode text NOT NULL DEFAULT 'analysis' CHECK(mode IN ('paper','analysis','approval','auto')), paused boolean NOT NULL DEFAULT true, UNIQUE(user_id,id), FOREIGN KEY(user_id,connection_id) REFERENCES public.connections(user_id,id), UNIQUE(connection_id,external_id));
CREATE TABLE IF NOT EXISTS public.strategies(id uuid PRIMARY KEY DEFAULT gen_random_uuid(), user_id uuid NOT NULL, account_id uuid NOT NULL, name text NOT NULL, paused boolean NOT NULL DEFAULT true, UNIQUE(user_id,id), FOREIGN KEY(user_id,account_id) REFERENCES public.accounts(user_id,id));
CREATE TABLE IF NOT EXISTS public.strategy_versions(user_id uuid NOT NULL, strategy_id uuid NOT NULL, version integer NOT NULL CHECK(version>0), rules jsonb NOT NULL CHECK(jsonb_typeof(rules)='object'), created_at timestamptz DEFAULT now(), PRIMARY KEY(user_id,strategy_id,version), FOREIGN KEY(user_id,strategy_id) REFERENCES public.strategies(user_id,id));
CREATE TABLE IF NOT EXISTS public.snapshots(id uuid PRIMARY KEY DEFAULT gen_random_uuid(), user_id uuid NOT NULL, account_id uuid NOT NULL, source text NOT NULL CHECK(source IN ('manual','broker','paper')), observed_at timestamptz NOT NULL, received_at timestamptz DEFAULT now(), equity numeric(24,8) NOT NULL, cash numeric(24,8) NOT NULL, realized_pnl numeric(24,8) NOT NULL, margin_debit numeric(24,8) NOT NULL CHECK(margin_debit>=0), currency char(3) NOT NULL, FOREIGN KEY(user_id,account_id) REFERENCES public.accounts(user_id,id));
CREATE TABLE IF NOT EXISTS public.opportunities(id uuid PRIMARY KEY DEFAULT gen_random_uuid(), user_id uuid NOT NULL, strategy_id uuid NOT NULL, version integer NOT NULL, ticket jsonb NOT NULL, expires_at timestamptz NOT NULL, UNIQUE(user_id,id), FOREIGN KEY(user_id,strategy_id,version) REFERENCES public.strategy_versions(user_id,strategy_id,version));
CREATE TABLE IF NOT EXISTS public.approvals(id uuid PRIMARY KEY DEFAULT gen_random_uuid(), user_id uuid NOT NULL, opportunity_id uuid NOT NULL, decision text NOT NULL CHECK(decision IN ('approve','decline')), ticket_hash text NOT NULL, created_at timestamptz DEFAULT now(), UNIQUE(user_id,opportunity_id), FOREIGN KEY(user_id,opportunity_id) REFERENCES public.opportunities(user_id,id));
CREATE TABLE IF NOT EXISTS public.orders(id uuid PRIMARY KEY DEFAULT gen_random_uuid(), user_id uuid NOT NULL, account_id uuid NOT NULL, idempotency_key text NOT NULL, ticket jsonb NOT NULL, state text NOT NULL CHECK(state IN ('reserved','submitted','unknown','partial','filled','cancelled','rejected')), UNIQUE(user_id,id), UNIQUE(user_id,idempotency_key), FOREIGN KEY(user_id,account_id) REFERENCES public.accounts(user_id,id));
CREATE TABLE IF NOT EXISTS public.executions(id uuid PRIMARY KEY DEFAULT gen_random_uuid(), user_id uuid NOT NULL, order_id uuid NOT NULL, provider_fill_id text NOT NULL, quantity integer NOT NULL CHECK(quantity>0), price numeric(24,8) NOT NULL CHECK(price>=0), fee numeric(24,8) NOT NULL CHECK(fee>=0), executed_at timestamptz NOT NULL, UNIQUE(user_id,order_id,provider_fill_id), FOREIGN KEY(user_id,order_id) REFERENCES public.orders(user_id,id));
CREATE TABLE IF NOT EXISTS public.journal(id uuid PRIMARY KEY DEFAULT gen_random_uuid(), user_id uuid NOT NULL, account_id uuid NOT NULL, note text NOT NULL CHECK(length(note)<=4000), created_at timestamptz DEFAULT now(), FOREIGN KEY(user_id,account_id) REFERENCES public.accounts(user_id,id));
CREATE TABLE IF NOT EXISTS public.audit(id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,user_id uuid NOT NULL REFERENCES public.users(id), event text NOT NULL, details jsonb NOT NULL, created_at timestamptz DEFAULT now());
CREATE OR REPLACE FUNCTION public.deny_mutation() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN RAISE EXCEPTION 'append-only record'; END $$;
CREATE OR REPLACE TRIGGER audit_immutable BEFORE UPDATE OR DELETE ON public.audit FOR EACH ROW EXECUTE FUNCTION public.deny_mutation();
CREATE OR REPLACE TRIGGER versions_immutable BEFORE UPDATE OR DELETE ON public.strategy_versions FOR EACH ROW EXECUTE FUNCTION public.deny_mutation();
CREATE OR REPLACE TRIGGER approvals_immutable BEFORE UPDATE OR DELETE ON public.approvals FOR EACH ROW EXECUTE FUNCTION public.deny_mutation();
CREATE OR REPLACE TRIGGER executions_immutable BEFORE UPDATE OR DELETE ON public.executions FOR EACH ROW EXECUTE FUNCTION public.deny_mutation();
CREATE INDEX IF NOT EXISTS snapshots_lookup ON public.snapshots(user_id,account_id,observed_at DESC);
CREATE INDEX IF NOT EXISTS audit_lookup ON public.audit(user_id,created_at DESC);

-- Establish a fail-closed boundary before installing the session functions.
DO $$
DECLARE relation text;
BEGIN
  FOREACH relation IN ARRAY ARRAY['connections', 'accounts', 'strategies', 'strategy_versions',
    'snapshots', 'opportunities', 'approvals', 'orders', 'executions', 'journal', 'audit'] LOOP
    EXECUTE format('ALTER TABLE public.%I ENABLE ROW LEVEL SECURITY', relation);
    EXECUTE format('ALTER TABLE public.%I FORCE ROW LEVEL SECURITY', relation);
    IF to_regprocedure('auth_api.current_tenant()') IS NULL THEN
      EXECUTE format('DROP POLICY IF EXISTS tenant ON public.%I', relation);
    END IF;
  END LOOP;
END;
$$;
COMMIT;
