-- Run as migration owner after 001.sql and after provisioning both LOGIN roles.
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

DO $$
DECLARE
  relation text;
  columns text;
BEGIN
  FOREACH relation IN ARRAY ARRAY['users', 'sessions', 'connections', 'accounts', 'strategies',
    'strategy_versions', 'snapshots', 'opportunities', 'approvals', 'orders', 'executions', 'audit'] LOOP
    SELECT string_agg(quote_ident(attname), ', ' ORDER BY attnum) INTO columns
      FROM pg_attribute
      WHERE attrelid = format('public.%I', relation)::regclass AND attnum > 0 AND NOT attisdropped;
    EXECUTE format('REVOKE ALL ON TABLE public.%I FROM PUBLIC, options_lab_auth, options_lab_runtime', relation);
    EXECUTE format('REVOKE ALL (%s) ON TABLE public.%I FROM PUBLIC, options_lab_auth, options_lab_runtime',
      columns, relation);
  END LOOP;
  -- Phase 008 owns journal grants once its structured columns exist.
  IF NOT EXISTS (SELECT FROM pg_attribute WHERE attrelid = 'public.journal'::regclass
      AND attname = 'traded_on' AND NOT attisdropped) THEN
    REVOKE ALL ON public.journal FROM PUBLIC, options_lab_auth, options_lab_runtime;
    GRANT SELECT, INSERT (user_id, account_id, note) ON public.journal TO options_lab_runtime;
  END IF;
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

COMMIT;
