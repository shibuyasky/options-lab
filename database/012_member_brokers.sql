-- Every username account gets its own brokerage workspace. Run by scripts/migrate.mjs after 011_user_state.sql.
-- The workspace id is the account id, so every tenant_id/user_id row policy already isolates it.
BEGIN;
SET LOCAL search_path = pg_catalog, public;
SET LOCAL client_min_messages = warning;
SELECT pg_advisory_xact_lock(352001, 10);

-- One SnapTrade identity per account. The owner's earlier Auth0 workspace stays in broker_users.
CREATE TABLE IF NOT EXISTS public.user_broker_connections (
  user_id uuid NOT NULL REFERENCES public.app_users(id) ON DELETE CASCADE,
  provider text NOT NULL DEFAULT 'snaptrade' CHECK (provider = 'snaptrade'),
  external_user_id text UNIQUE,
  external_user_secret_enc jsonb,
  status text NOT NULL CHECK (status IN ('connected', 'pending', 'disconnected')),
  connected_at timestamptz,
  last_synced_at timestamptz,
  PRIMARY KEY (user_id, provider),
  CHECK ((status = 'disconnected') = (external_user_id IS NULL) AND (external_user_id IS NULL) = (external_user_secret_enc IS NULL))
);

CREATE OR REPLACE FUNCTION auth_api.account_workspace(p_hash text)
RETURNS TABLE(id uuid, role text, assurance text)
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog AS $$
DECLARE account uuid;
BEGIN
  SELECT s.user_id INTO account FROM public.app_sessions s JOIN public.app_users a ON a.id = s.user_id
    WHERE s.token_hash = p_hash AND s.revoked_at IS NULL AND s.expires_at > statement_timestamp() AND a.status = 'active';
  IF account IS NULL THEN RETURN; END IF;
  INSERT INTO public.users(id, issuer, subject) VALUES (account, 'options-lab:account', account::text) ON CONFLICT DO NOTHING;
  RETURN QUERY SELECT u.id, u.role, 'password'::text FROM public.users u
    WHERE u.id = account AND u.issuer = 'options-lab:account' AND NOT u.disabled;
END;
$$;

-- Replaces the definition in migrate_all.sql: an Auth0 session, or a live username session with a workspace.
-- Signing out, expiry and disabling the account each close the workspace at once.
CREATE OR REPLACE FUNCTION auth_api.current_tenant()
RETURNS uuid LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog AS $$
  SELECT id FROM auth_api.read_session(current_setting('app.session_hash', true))
  UNION ALL
  SELECT u.id FROM public.app_sessions s
    JOIN public.app_users a ON a.id = s.user_id AND a.status = 'active'
    JOIN public.users u ON u.id = a.id AND u.issuer = 'options-lab:account' AND NOT u.disabled
    WHERE s.token_hash = current_setting('app.session_hash', true)
      AND s.revoked_at IS NULL AND s.expires_at > statement_timestamp()
  LIMIT 1;
$$;

CREATE OR REPLACE FUNCTION auth_api.is_account_workspace()
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog AS $$
  SELECT EXISTS (SELECT 1 FROM public.users WHERE id = auth_api.current_tenant() AND issuer = 'options-lab:account');
$$;

REVOKE ALL ON FUNCTION auth_api.account_workspace(text), auth_api.is_account_workspace()
  FROM PUBLIC, options_lab_auth, options_lab_runtime;
GRANT EXECUTE ON FUNCTION auth_api.account_workspace(text) TO options_lab_auth;
GRANT EXECUTE ON FUNCTION auth_api.is_account_workspace() TO options_lab_runtime;

ALTER TABLE public.user_broker_connections ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.user_broker_connections FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS tenant ON public.user_broker_connections;
CREATE POLICY tenant ON public.user_broker_connections TO options_lab_runtime
  USING (user_id = (SELECT auth_api.current_tenant()))
  WITH CHECK (user_id = (SELECT auth_api.current_tenant()));
REVOKE ALL ON public.user_broker_connections FROM PUBLIC, options_lab_auth, options_lab_runtime;
GRANT SELECT, INSERT, UPDATE ON public.user_broker_connections TO options_lab_runtime;
COMMIT;
