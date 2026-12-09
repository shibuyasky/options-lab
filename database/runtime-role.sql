-- Run as migration owner after 001.sql and after provisioning both LOGIN roles.
BEGIN;
REVOKE CREATE ON SCHEMA public FROM PUBLIC;
DO $$
BEGIN
  IF (SELECT count(*) FROM pg_catalog.pg_roles
      WHERE rolname IN ('options_lab_auth', 'options_lab_runtime')
        AND rolcanlogin AND NOT (rolsuper OR rolbypassrls OR rolcreaterole OR rolcreatedb OR rolreplication)) <> 2
    OR EXISTS (SELECT 1 FROM pg_catalog.pg_auth_members m
      JOIN pg_catalog.pg_roles r ON r.oid = m.member
      WHERE r.rolname IN ('options_lab_auth', 'options_lab_runtime'))
    OR EXISTS (SELECT 1 FROM pg_catalog.pg_class c
      JOIN pg_catalog.pg_roles r ON r.oid = c.relowner
      JOIN pg_catalog.pg_namespace n ON n.oid = c.relnamespace
      WHERE n.nspname = 'public' AND r.rolname IN ('options_lab_auth', 'options_lab_runtime'))
  THEN
    RAISE EXCEPTION 'Provision two unprivileged, nonowner runtime login roles without role memberships';
  END IF;
END;
$$;
REVOKE ALL PRIVILEGES ON public.users, public.sessions, public.connections,
  public.accounts, public.strategies, public.strategy_versions, public.snapshots,
  public.opportunities, public.approvals, public.orders, public.executions,
  public.journal, public.audit FROM PUBLIC, options_lab_auth, options_lab_runtime;
REVOKE INSERT (issuer, subject), UPDATE (subject) ON public.users FROM options_lab_runtime;
REVOKE INSERT (token_hash, user_id, expires_at, assurance, authenticated_at),
  UPDATE (revoked_at) ON public.sessions FROM options_lab_runtime;

CREATE SCHEMA auth_api;
REVOKE ALL ON SCHEMA auth_api FROM PUBLIC;
GRANT USAGE ON SCHEMA auth_api TO options_lab_auth, options_lab_runtime;

CREATE FUNCTION auth_api.resolve_identity(p_issuer text, p_subject text)
RETURNS TABLE(id uuid, disabled boolean)
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog AS $$
BEGIN
  INSERT INTO public.users(issuer, subject) VALUES (p_issuer, p_subject)
  ON CONFLICT (issuer, subject) DO NOTHING;
  RETURN QUERY SELECT u.id, u.disabled FROM public.users u
    WHERE u.issuer = p_issuer AND u.subject = p_subject FOR SHARE;
END;
$$;

CREATE FUNCTION auth_api.create_session(p_hash text, p_user uuid, p_assurance text, p_authenticated_at timestamptz)
RETURNS void LANGUAGE sql SECURITY DEFINER SET search_path = pg_catalog AS $$
  INSERT INTO public.sessions(token_hash, user_id, expires_at, assurance, authenticated_at)
  SELECT p_hash, u.id, statement_timestamp() + interval '8 hours', p_assurance, p_authenticated_at
    FROM public.users u WHERE u.id = p_user AND NOT u.disabled;
$$;

CREATE FUNCTION auth_api.read_session(p_hash text)
RETURNS TABLE(id uuid, role text, assurance text)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog AS $$
  SELECT u.id, u.role, s.assurance
    FROM public.sessions s JOIN public.users u ON u.id = s.user_id
    WHERE s.token_hash = p_hash AND s.revoked_at IS NULL
      AND s.expires_at > statement_timestamp() AND NOT u.disabled;
$$;

CREATE FUNCTION auth_api.revoke_session(p_hash text)
RETURNS void LANGUAGE sql SECURITY DEFINER SET search_path = pg_catalog AS $$
  UPDATE public.sessions SET revoked_at = statement_timestamp()
    WHERE token_hash = p_hash AND revoked_at IS NULL;
$$;

CREATE FUNCTION auth_api.current_tenant()
RETURNS uuid LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog AS $$
  SELECT id FROM auth_api.read_session(current_setting('app.session_hash', true));
$$;

REVOKE ALL ON ALL FUNCTIONS IN SCHEMA auth_api FROM PUBLIC;
GRANT EXECUTE ON FUNCTION auth_api.resolve_identity(text,text),
  auth_api.create_session(text,uuid,text,timestamptz), auth_api.read_session(text),
  auth_api.revoke_session(text) TO options_lab_auth;
GRANT EXECUTE ON FUNCTION auth_api.current_tenant() TO options_lab_runtime;

DO $$
DECLARE relation text;
BEGIN
  FOREACH relation IN ARRAY ARRAY['connections','accounts','strategies','strategy_versions',
    'snapshots','opportunities','approvals','orders','executions','journal','audit'] LOOP
    EXECUTE format('ALTER POLICY tenant ON public.%I TO options_lab_runtime
      USING (user_id = (SELECT auth_api.current_tenant()))
      WITH CHECK (user_id = (SELECT auth_api.current_tenant()))', relation);
  END LOOP;
END;
$$;

GRANT USAGE ON SCHEMA public TO options_lab_runtime;
GRANT SELECT, INSERT ON public.accounts, public.strategies, public.strategy_versions,
  public.snapshots, public.journal, public.audit TO options_lab_runtime;
GRANT UPDATE (paused) ON public.strategies TO options_lab_runtime;
GRANT SELECT (id, user_id, provider, state, created_at) ON public.connections TO options_lab_runtime;
GRANT SELECT ON public.opportunities, public.orders TO options_lab_runtime;
GRANT USAGE ON SEQUENCE public.audit_id_seq TO options_lab_runtime;
COMMIT;
