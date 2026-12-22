-- Run with `npm run db:migrate -- --state-rls` only after every deployment on this database, Production included,
-- binds app.session_hash (6.3 Phase 4 or later). Older ones would show members empty Paper accounts.
-- Username sessions can save Paper without provisioning a broker workspace.
BEGIN;
SET LOCAL search_path = pg_catalog, public;
SELECT pg_advisory_xact_lock(352001, 10);

CREATE OR REPLACE FUNCTION auth_api.state_actor(require_owner boolean)
RETURNS uuid LANGUAGE sql STABLE SECURITY INVOKER SET search_path = pg_catalog AS $$
  SELECT s.user_id FROM public.app_sessions s
  JOIN public.app_users u ON u.id = s.user_id
  WHERE s.token_hash = current_setting('app.session_hash', true)
    AND s.revoked_at IS NULL AND s.expires_at > statement_timestamp()
    AND u.status = 'active' AND (NOT require_owner OR u.role = 'owner');
$$;

-- Only the owner insight projection may cross accounts. Do not return the watchlist.
CREATE OR REPLACE FUNCTION auth_api.owner_paper_state(p_user uuid)
RETURNS TABLE(data jsonb, revision integer, updated_at timestamptz)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog AS $$
  SELECT jsonb_build_object('paper', st.data->'paper'), st.revision, st.updated_at
  FROM public.app_user_state st
  WHERE st.user_id = p_user AND auth_api.state_actor(true) IS NOT NULL;
$$;

REVOKE ALL ON FUNCTION auth_api.state_actor(boolean), auth_api.owner_paper_state(uuid)
  FROM PUBLIC, options_lab_runtime, options_lab_auth;
GRANT EXECUTE ON FUNCTION auth_api.state_actor(boolean), auth_api.owner_paper_state(uuid)
  TO options_lab_auth;

DROP POLICY IF EXISTS own_state ON public.app_user_state;
CREATE POLICY own_state ON public.app_user_state TO options_lab_auth
  USING (user_id = (SELECT auth_api.state_actor(false)))
  WITH CHECK (user_id = (SELECT auth_api.state_actor(false)));

-- The migration role owns the definer function. FORCE also subjects it to RLS.
DROP POLICY IF EXISTS owner_paper_read ON public.app_user_state;
CREATE POLICY owner_paper_read ON public.app_user_state FOR SELECT TO CURRENT_USER
  USING ((SELECT auth_api.state_actor(true)) IS NOT NULL);
ALTER TABLE public.app_user_state ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.app_user_state FORCE ROW LEVEL SECURITY;
COMMIT;
