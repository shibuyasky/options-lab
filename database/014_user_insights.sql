-- Last-seen time, Leaderboard opt-in and the owner's per-account Live totals. Run by scripts/migrate.mjs after 013_wheel_realized_stock.sql.
BEGIN;
SET LOCAL search_path = pg_catalog, public;
SET LOCAL client_min_messages = warning;
SELECT pg_advisory_xact_lock(352001, 10);

ALTER TABLE public.app_users ADD COLUMN IF NOT EXISTS last_seen_at timestamptz;
ALTER TABLE public.app_users ADD COLUMN IF NOT EXISTS leaderboard_opt_in boolean NOT NULL DEFAULT false;
-- 010 revokes and re-grants on every run, so this has to be granted again each time.
GRANT UPDATE (last_seen_at) ON public.app_users TO options_lab_auth;

-- Both tables FORCE row security and their only policy names options_lab_runtime, so without this the definer
-- function below would read nothing unless the migration role holds BYPASSRLS. Neon's owner does, so no policy is added
-- there: releases before 6.4 fail their health check, and close Live, when a second policy exists.
DROP POLICY IF EXISTS owner_summary ON public.user_broker_connections;
DROP POLICY IF EXISTS owner_summary ON public.wheel_ledger;
DO $$ BEGIN
  IF NOT (SELECT rolbypassrls OR rolsuper FROM pg_roles WHERE rolname = current_user) THEN
    CREATE POLICY owner_summary ON public.user_broker_connections FOR SELECT TO CURRENT_USER USING (true);
    CREATE POLICY owner_summary ON public.wheel_ledger FOR SELECT TO CURRENT_USER USING (true);
  END IF;
END $$;

-- Totals only, for a signed-in owner. Anyone else gets no row. The workspace id is the account id (012).
CREATE OR REPLACE FUNCTION auth_api.owner_live_summary(p_hash text, p_user uuid)
RETURNS TABLE(connected boolean, last_synced_at timestamptz, closed_cycles integer, open_cycles integer, wins integer,
  net_premium numeric, realized_stock numeric)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog AS $$
  WITH cycles AS (
    -- A reconnected broker can import one cycle under a second account id: keep the newest copy.
    SELECT DISTINCT ON (l.cycle_id) l.closed_at, l.net_premium, l.realized_stock FROM public.wheel_ledger l
      WHERE l.tenant_id = p_user AND l.currency = 'USD' AND l.reconciled AND l.tracked
      ORDER BY l.cycle_id, l.reconciled_at DESC
  ), broker AS (
    SELECT coalesce(bool_or(b.status = 'connected'), false) AS connected, max(b.last_synced_at) AS last_synced_at
      FROM public.user_broker_connections b WHERE b.user_id = p_user
  )
  SELECT broker.connected, broker.last_synced_at,
      count(*) FILTER (WHERE c.closed_at IS NOT NULL)::integer,
      count(*) FILTER (WHERE c.closed_at IS NULL AND c.net_premium IS NOT NULL)::integer,
      count(*) FILTER (WHERE c.closed_at IS NOT NULL AND c.net_premium + c.realized_stock > 0)::integer,
      coalesce(sum(c.net_premium), 0), coalesce(sum(c.realized_stock), 0)
    FROM broker LEFT JOIN cycles c ON true
    WHERE EXISTS (SELECT 1 FROM public.app_sessions s JOIN public.app_users a ON a.id = s.user_id
      WHERE s.token_hash = p_hash AND s.revoked_at IS NULL AND s.expires_at > statement_timestamp()
        AND a.status = 'active' AND a.role = 'owner')
    GROUP BY broker.connected, broker.last_synced_at;
$$;
REVOKE ALL ON FUNCTION auth_api.owner_live_summary(text, uuid) FROM PUBLIC, options_lab_auth, options_lab_runtime;
GRANT EXECUTE ON FUNCTION auth_api.owner_live_summary(text, uuid) TO options_lab_auth;
COMMIT;
