-- Staged draft. Apply only after Phase 2.3 schema and runtime-role.sql.
BEGIN;

ALTER TABLE public.strategies ADD COLUMN IF NOT EXISTS phase3_mode text NOT NULL DEFAULT 'analysis_only'
  CHECK (phase3_mode IN ('paper','analysis_only','approval_required','auto_scoped'));
ALTER TABLE public.strategy_versions ADD COLUMN IF NOT EXISTS schema_version smallint NOT NULL DEFAULT 1
  CHECK (schema_version > 0);
CREATE UNIQUE INDEX IF NOT EXISTS strategies_user_account_id_idx ON public.strategies(user_id,account_id,id);

CREATE TABLE IF NOT EXISTS public.order_proposals (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL,
  account_id uuid NOT NULL,
  strategy_id uuid NOT NULL,
  strategy_version integer NOT NULL,
  mode text NOT NULL CHECK (mode IN ('paper','analysis_only','approval_required','auto_scoped')),
  ticket jsonb NOT NULL CHECK (jsonb_typeof(ticket) = 'object'),
  status text NOT NULL DEFAULT 'queued' CHECK (status IN ('analysis','queued','awaiting_approval','filled','declined','expired')),
  created_at timestamptz NOT NULL DEFAULT statement_timestamp(),
  expires_at timestamptz NOT NULL CHECK (expires_at > created_at),
  UNIQUE (user_id,account_id,id),
  UNIQUE (user_id,account_id,id,mode),
  FOREIGN KEY (user_id,account_id,strategy_id) REFERENCES public.strategies(user_id,account_id,id),
  FOREIGN KEY (user_id,strategy_id,strategy_version) REFERENCES public.strategy_versions(user_id,strategy_id,version)
);

CREATE TABLE IF NOT EXISTS public.idempotency_keys (
  user_id uuid NOT NULL,
  account_id uuid NOT NULL,
  key text NOT NULL CHECK (length(key) BETWEEN 1 AND 128),
  fingerprint text NOT NULL CHECK (fingerprint ~ '^[0-9a-f]{64}$'),
  proposal_id uuid NOT NULL,
  created_at timestamptz NOT NULL DEFAULT statement_timestamp(),
  PRIMARY KEY (user_id,account_id,key),
  FOREIGN KEY (user_id,account_id,proposal_id) REFERENCES public.order_proposals(user_id,account_id,id)
);

CREATE TABLE IF NOT EXISTS public.trade_executions (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL,
  account_id uuid NOT NULL,
  proposal_id uuid NOT NULL,
  quantity integer NOT NULL CHECK (quantity > 0),
  credit_cents bigint NOT NULL CHECK (credit_cents > 0),
  execution_mode text NOT NULL DEFAULT 'paper' CHECK (execution_mode = 'paper'),
  executed_at timestamptz NOT NULL DEFAULT statement_timestamp(),
  UNIQUE (user_id,account_id,proposal_id),
  UNIQUE (user_id,account_id,id),
  FOREIGN KEY (user_id,account_id,proposal_id,execution_mode) REFERENCES public.order_proposals(user_id,account_id,id,mode)
);

CREATE TABLE IF NOT EXISTS public.journal_entries (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL,
  account_id uuid NOT NULL,
  execution_id uuid,
  kind text NOT NULL,
  entry jsonb NOT NULL CHECK (jsonb_typeof(entry) = 'object'),
  created_at timestamptz NOT NULL DEFAULT statement_timestamp(),
  FOREIGN KEY (user_id,account_id) REFERENCES public.accounts(user_id,id),
  FOREIGN KEY (user_id,account_id,execution_id) REFERENCES public.trade_executions(user_id,account_id,id)
);

CREATE TABLE IF NOT EXISTS public.portfolio_recovery_snapshots (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL,
  account_id uuid NOT NULL,
  original_basis_cents bigint CHECK (original_basis_cents >= 0),
  realized_pnl_cents bigint NOT NULL,
  unrealized_pnl_cents bigint NOT NULL,
  cumulative_premium_cents bigint NOT NULL CHECK (cumulative_premium_cents >= 0),
  margin_reduction_cents bigint NOT NULL,
  remaining_loss_cents bigint NOT NULL CHECK (remaining_loss_cents >= 0),
  captured_at timestamptz NOT NULL DEFAULT statement_timestamp(),
  FOREIGN KEY (user_id,account_id) REFERENCES public.accounts(user_id,id)
);

CREATE TABLE IF NOT EXISTS public.audit_events (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL REFERENCES public.users(id),
  account_id uuid,
  kind text NOT NULL CHECK (kind IN ('scan','proposal','revalidation-failure','approval','decline','paper-fill','kill-switch')),
  details jsonb NOT NULL CHECK (jsonb_typeof(details) = 'object'),
  created_at timestamptz NOT NULL DEFAULT statement_timestamp(),
  FOREIGN KEY (user_id,account_id) REFERENCES public.accounts(user_id,id)
);

DO $migration$
DECLARE relation text;
BEGIN
  FOREACH relation IN ARRAY ARRAY['strategies','strategy_versions','order_proposals','idempotency_keys',
    'trade_executions','journal_entries','portfolio_recovery_snapshots','audit_events'] LOOP
    EXECUTE format('ALTER TABLE public.%I ENABLE ROW LEVEL SECURITY',relation);
    EXECUTE format('ALTER TABLE public.%I FORCE ROW LEVEL SECURITY',relation);
    EXECUTE format('DROP POLICY IF EXISTS tenant ON public.%I',relation);
    EXECUTE format('CREATE POLICY tenant ON public.%I TO options_lab_runtime
      USING (user_id = (SELECT auth_api.current_tenant()))
      WITH CHECK (user_id = (SELECT auth_api.current_tenant()))',relation);
  END LOOP;

  FOREACH relation IN ARRAY ARRAY['idempotency_keys','trade_executions','journal_entries',
    'portfolio_recovery_snapshots','audit_events'] LOOP
    EXECUTE format('DROP TRIGGER IF EXISTS phase3_append_only ON public.%I',relation);
    EXECUTE format('CREATE TRIGGER phase3_append_only BEFORE UPDATE OR DELETE ON public.%I
      FOR EACH ROW EXECUTE FUNCTION public.deny_mutation()',relation);
    EXECUTE format('DROP TRIGGER IF EXISTS phase3_no_truncate ON public.%I',relation);
    EXECUTE format('CREATE TRIGGER phase3_no_truncate BEFORE TRUNCATE ON public.%I
      FOR EACH STATEMENT EXECUTE FUNCTION public.deny_mutation()',relation);
  END LOOP;
END;
$migration$;

REVOKE ALL ON public.order_proposals,public.idempotency_keys,public.trade_executions,
  public.journal_entries,public.portfolio_recovery_snapshots,public.audit_events FROM PUBLIC,options_lab_runtime;
GRANT SELECT,INSERT ON public.order_proposals,public.idempotency_keys,public.trade_executions,
  public.journal_entries,public.portfolio_recovery_snapshots,public.audit_events TO options_lab_runtime;
GRANT UPDATE (status) ON public.order_proposals TO options_lab_runtime;
COMMIT;
