-- Apply as the migration owner after 008_alerts_journal.sql.
BEGIN;
SET LOCAL search_path = pg_catalog, public;
SET LOCAL client_min_messages = warning;
SELECT pg_advisory_xact_lock(352001, 10);

-- Migration 003 granted both roles direct access to identity and execution tables.
-- Restore the runtime grants from runtime-role.sql for the affected legacy tables.
REVOKE ALL PRIVILEGES ON public.users, public.sessions, public.connections,
  public.accounts, public.strategies, public.strategy_versions, public.snapshots,
  public.opportunities, public.approvals, public.orders, public.executions, public.audit
  FROM PUBLIC, options_lab_auth, options_lab_runtime;
REVOKE ALL PRIVILEGES ON public.broker_users, public.broker_portfolios, public.broker_authorizations
  FROM PUBLIC, options_lab_auth;
REVOKE ALL PRIVILEGES ON SEQUENCE public.audit_id_seq FROM PUBLIC, options_lab_auth, options_lab_runtime;

GRANT SELECT, INSERT ON public.accounts, public.strategies, public.strategy_versions,
  public.snapshots, public.audit TO options_lab_runtime;
GRANT UPDATE (paused) ON public.strategies TO options_lab_runtime;
GRANT SELECT (id, user_id, provider, state, created_at) ON public.connections TO options_lab_runtime;
GRANT SELECT ON public.opportunities, public.orders TO options_lab_runtime;
GRANT USAGE ON SEQUENCE public.audit_id_seq TO options_lab_runtime;

ALTER DEFAULT PRIVILEGES IN SCHEMA public
  REVOKE SELECT, INSERT, UPDATE, DELETE ON TABLES FROM options_lab_auth, options_lab_runtime;
ALTER DEFAULT PRIVILEGES IN SCHEMA public
  REVOKE USAGE, SELECT ON SEQUENCES FROM options_lab_auth, options_lab_runtime;

COMMIT;
