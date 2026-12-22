-- User leaderboard and ranked Paper accounts. Run by scripts/migrate.mjs after 015 and before the optional 016.
-- Every run re-grants, because migrate_all.sql revokes all function grants in auth_api first.
BEGIN;
SET LOCAL search_path = pg_catalog, public;
SET LOCAL client_min_messages = warning;
SELECT pg_advisory_xact_lock(352001, 10);

CREATE TABLE IF NOT EXISTS public.ul_enrollments (
  user_id uuid NOT NULL REFERENCES public.app_users(id) ON DELETE CASCADE,
  mode text NOT NULL CHECK (mode IN ('paper', 'live')),
  pseudonym text NOT NULL CHECK (pseudonym ~ '^[A-Za-z0-9][A-Za-z0-9 _-]{2,19}$'),
  opted_in boolean NOT NULL,
  enrolled_at timestamptz NOT NULL DEFAULT now(),
  opted_out_at timestamptz,
  PRIMARY KEY (user_id, mode)
);
-- "Theta Fox" and "theta-fox" are one name, so nobody can pose as somebody else with a space or a dash.
CREATE UNIQUE INDEX IF NOT EXISTS ul_enrollments_pseudonym_key
  ON public.ul_enrollments(mode, lower(regexp_replace(pseudonym, '[^A-Za-z0-9]', '', 'g')));

-- Money is integer cents. There is no balance column: cash, collateral and shares are always replayed from ul_events.
CREATE TABLE IF NOT EXISTS public.ul_accounts (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL REFERENCES public.app_users(id) ON DELETE CASCADE,
  mode text NOT NULL DEFAULT 'paper' CHECK (mode IN ('paper', 'live')),
  starting_cash_cents bigint NOT NULL DEFAULT 10000000 CHECK (starting_cash_cents = 10000000),
  opened_at timestamptz NOT NULL,
  event_seq integer NOT NULL DEFAULT 0,
  UNIQUE (user_id, mode),
  UNIQUE (id, user_id)
);

CREATE TABLE IF NOT EXISTS public.ul_events (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  account_id uuid NOT NULL,
  user_id uuid NOT NULL,
  seq integer NOT NULL,
  idempotency_key text NOT NULL CHECK (char_length(idempotency_key) BETWEEN 1 AND 100),
  request_hash text NOT NULL CHECK (request_hash ~ '^[a-f0-9]{64}$'),
  type text NOT NULL CHECK (type IN ('STO', 'BTC', 'EXPIRE', 'ASSIGN', 'CALLED')),
  ticker text NOT NULL CHECK (ticker ~ '^[A-Z][A-Z0-9.-]{0,14}$'),
  kind text NOT NULL CHECK (kind IN ('PUT', 'CALL')),
  strike_cents integer NOT NULL CHECK (strike_cents > 0),
  expiration date NOT NULL,
  contracts integer NOT NULL CHECK (contracts BETWEEN 1 AND 1000000),
  price_cents integer NOT NULL CHECK (price_cents >= 0),
  fee_cents integer NOT NULL CHECK (fee_cents >= 0),
  -- The opening leg of a roll names its closing leg.
  roll_of uuid REFERENCES public.ul_events(id) ON DELETE CASCADE,
  quote_evidence_jsonb jsonb NOT NULL CHECK (jsonb_typeof(quote_evidence_jsonb) = 'object'),
  at timestamptz NOT NULL,
  recorded_at timestamptz NOT NULL DEFAULT now(),
  CHECK (type <> 'ASSIGN' OR kind = 'PUT'),
  CHECK (type <> 'CALLED' OR kind = 'CALL'),
  UNIQUE (account_id, idempotency_key),
  UNIQUE (account_id, seq),
  FOREIGN KEY (account_id, user_id) REFERENCES public.ul_accounts(id, user_id) ON DELETE CASCADE
);

CREATE TABLE IF NOT EXISTS public.ul_daily_nav (
  account_id uuid NOT NULL,
  user_id uuid NOT NULL,
  nav_date date NOT NULL,
  nav_cents bigint NOT NULL,
  flow_cents bigint NOT NULL DEFAULT 0,
  estimated boolean NOT NULL,
  marks_jsonb jsonb NOT NULL,
  recorded_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (account_id, nav_date),
  FOREIGN KEY (account_id, user_id) REFERENCES public.ul_accounts(id, user_id) ON DELETE CASCADE
);
CREATE INDEX IF NOT EXISTS ul_daily_nav_date ON public.ul_daily_nav(nav_date);

CREATE TABLE IF NOT EXISTS public.ul_closed_cycles (
  cycle_id uuid PRIMARY KEY,
  account_id uuid NOT NULL,
  user_id uuid NOT NULL,
  closed_on date NOT NULL,
  pnl_cents bigint NOT NULL,
  win boolean NOT NULL,
  FOREIGN KEY (account_id, user_id) REFERENCES public.ul_accounts(id, user_id) ON DELETE CASCADE
);
CREATE INDEX IF NOT EXISTS ul_closed_cycles_account ON public.ul_closed_cycles(account_id, closed_on);

CREATE TABLE IF NOT EXISTS public.ul_runs (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  mode text NOT NULL CHECK (mode IN ('paper', 'live')),
  period text NOT NULL CHECK (period IN ('weekly', 'monthly', 'all')),
  session_date date NOT NULL,
  accounts integer NOT NULL,
  status text NOT NULL DEFAULT 'draft' CHECK (status IN ('draft', 'published')),
  published_at timestamptz,
  UNIQUE (mode, period, session_date, accounts),
  CHECK ((status = 'published') = (published_at IS NOT NULL))
);

CREATE TABLE IF NOT EXISTS public.ul_results (
  run_id uuid NOT NULL REFERENCES public.ul_runs(id) ON DELETE CASCADE,
  account_id uuid NOT NULL,
  user_id uuid NOT NULL,
  rank integer NOT NULL CHECK (rank > 0),
  score double precision NOT NULL,
  twr double precision NOT NULL,
  max_drawdown double precision NOT NULL,
  wins integer NOT NULL,
  closed integer NOT NULL CHECK (closed >= wins),
  PRIMARY KEY (run_id, account_id),
  FOREIGN KEY (account_id, user_id) REFERENCES public.ul_accounts(id, user_id) ON DELETE CASCADE
);

-- One row per finished session: who is working on it and how far the pass has come.
CREATE TABLE IF NOT EXISTS public.ul_job_checkpoints (
  session_date date PRIMARY KEY,
  lease uuid NOT NULL,
  lease_until timestamptz NOT NULL,
  after_account uuid
);

DO $$
DECLARE relation text;
BEGIN
  FOREACH relation IN ARRAY ARRAY['ul_enrollments', 'ul_accounts', 'ul_events', 'ul_daily_nav', 'ul_closed_cycles', 'ul_results'] LOOP
    EXECUTE format('ALTER TABLE public.%I ENABLE ROW LEVEL SECURITY', relation);
    EXECUTE format('ALTER TABLE public.%I FORCE ROW LEVEL SECURITY', relation);
    EXECUTE format('DROP POLICY IF EXISTS own_rows ON public.%I', relation);
    EXECUTE format('CREATE POLICY own_rows ON public.%I TO options_lab_runtime
      USING (user_id = (SELECT nullif(current_setting(''app.current_user_id'', true), '''')::uuid))
      WITH CHECK (user_id = (SELECT nullif(current_setting(''app.current_user_id'', true), '''')::uuid))', relation);
    -- FORCE also binds the migration role, which owns the definer functions and the views below.
    EXECUTE format('DROP POLICY IF EXISTS owner_functions ON public.%I', relation);
    EXECUTE format('CREATE POLICY owner_functions ON public.%I TO CURRENT_USER USING (true) WITH CHECK (true)', relation);
  END LOOP;
END;
$$;

-- Internal: every result of the newest published run whose user still consents and is active, ranked again without the others.
CREATE OR REPLACE VIEW public.v_ul_consenting AS
  SELECT l.mode, l.period, l.published_at, r.user_id, e.pseudonym, r.rank AS stored_rank,
    row_number() OVER (PARTITION BY l.id ORDER BY r.rank)::integer AS rank,
    count(*) OVER (PARTITION BY l.id)::integer AS eligible_count,
    r.score, r.twr, r.max_drawdown, r.wins, r.closed
  FROM (SELECT DISTINCT ON (mode, period) * FROM public.ul_runs WHERE status = 'published'
    ORDER BY mode, period, session_date DESC, published_at DESC, accounts DESC) l
  JOIN public.ul_results r ON r.run_id = l.id
  JOIN public.ul_enrollments e ON e.user_id = r.user_id AND e.mode = l.mode AND e.opted_in
  JOIN public.app_users u ON u.id = r.user_id AND u.status = 'active';

CREATE OR REPLACE VIEW public.v_ul_public_top10 AS
  SELECT mode, period, rank, pseudonym, score, twr * 100 AS twr_pct, max_drawdown * 100 AS max_drawdown_pct,
    100.0::double precision * wins / nullif(closed, 0) AS win_rate_pct, closed AS closed_cycles
  FROM public.v_ul_consenting WHERE eligible_count >= 10 AND stored_rank <= 50 AND rank <= 10;

-- Counts and the publish time only.
CREATE OR REPLACE FUNCTION auth_api.ul_public_status(p_mode text, p_period text)
RETURNS TABLE(published_at timestamptz, eligible_count integer)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog AS $$
  SELECT (SELECT max(r.published_at) FROM public.ul_runs r WHERE r.mode = p_mode AND r.period = p_period AND r.status = 'published'),
    (SELECT count(*)::integer FROM public.v_ul_consenting v WHERE v.mode = p_mode AND v.period = p_period);
$$;

CREATE OR REPLACE FUNCTION auth_api.ul_my_result(p_mode text, p_period text)
RETURNS TABLE(rank integer, score double precision)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog AS $$
  SELECT v.rank, v.score FROM public.v_ul_consenting v WHERE v.mode = p_mode AND v.period = p_period
    AND v.user_id = nullif(current_setting('app.current_user_id', true), '')::uuid;
$$;

-- UL001: still in the 7-day cooldown. UL002: the pseudonym would reveal the account.
CREATE OR REPLACE FUNCTION auth_api.ul_set_consent(p_mode text, p_opt_in boolean, p_pseudonym text)
RETURNS TABLE(opted_in boolean, pseudonym text, cooldown_until timestamptz)
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog AS $$
#variable_conflict use_column
DECLARE
  actor uuid := nullif(current_setting('app.current_user_id', true), '')::uuid;
  person public.app_users;
  saved public.ul_enrollments;
BEGIN
  -- The row lock makes two requests from one user take turns.
  SELECT * INTO person FROM public.app_users u WHERE u.id = actor AND u.status = 'active' FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'No active account' USING ERRCODE = '42501'; END IF;
  SELECT * INTO saved FROM public.ul_enrollments e WHERE e.user_id = actor AND e.mode = p_mode;
  IF p_opt_in THEN
    IF NOT saved.opted_in AND saved.opted_out_at > now() - interval '7 days' THEN
      RAISE EXCEPTION 'Cooldown active' USING ERRCODE = 'UL001';
    END IF;
    IF EXISTS (SELECT 1 FROM unnest(ARRAY[person.username, person.display_name, split_part(person.email, '@', 1)]) name
        WHERE regexp_replace(lower(name), '[^a-z0-9]', '', 'g') = regexp_replace(lower(p_pseudonym), '[^a-z0-9]', '', 'g')) THEN
      RAISE EXCEPTION 'Pseudonym reveals the account' USING ERRCODE = 'UL002';
    END IF;
    INSERT INTO public.ul_enrollments AS e (user_id, mode, pseudonym, opted_in) VALUES (actor, p_mode, p_pseudonym, true)
      ON CONFLICT (user_id, mode) DO UPDATE SET pseudonym = excluded.pseudonym, opted_in = true, opted_out_at = NULL;
  ELSE
    UPDATE public.ul_enrollments e SET opted_in = false, opted_out_at = now()
      WHERE e.user_id = actor AND e.mode = p_mode AND e.opted_in;
  END IF;
  UPDATE public.app_users u SET leaderboard_opt_in =
    EXISTS (SELECT 1 FROM public.ul_enrollments e WHERE e.user_id = actor AND e.opted_in) WHERE u.id = actor;
  RETURN QUERY SELECT e.opted_in, e.pseudonym, e.opted_out_at + interval '7 days'
    FROM public.ul_enrollments e WHERE e.user_id = actor AND e.mode = p_mode;
END;
$$;

-- Accounts opened by that session's close that have no net asset value for it yet.
CREATE OR REPLACE FUNCTION auth_api.ul_job_accounts(p_mode text, p_session date, p_close timestamptz, p_after uuid, p_limit integer)
RETURNS TABLE(account_id uuid, user_id uuid)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog AS $$
  SELECT a.id, a.user_id FROM public.ul_accounts a
  WHERE a.mode = p_mode AND a.opened_at <= p_close AND (p_after IS NULL OR a.id > p_after)
    AND NOT EXISTS (SELECT 1 FROM public.ul_daily_nav n WHERE n.account_id = a.id AND n.nav_date = p_session)
  ORDER BY a.id LIMIT p_limit;
$$;

-- What scoring needs for each consenting, active user who has a net asset value for that session.
CREATE OR REPLACE FUNCTION auth_api.ul_job_metrics(p_mode text, p_session date)
RETURNS TABLE(account_id uuid, enrolled_at timestamptz, days jsonb, cycles jsonb)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog AS $$
  SELECT a.id, e.enrolled_at,
    (SELECT jsonb_agg(jsonb_build_object('date', n.nav_date, 'nav', n.nav_cents, 'flow', n.flow_cents) ORDER BY n.nav_date)
      FROM public.ul_daily_nav n WHERE n.account_id = a.id AND n.nav_date <= p_session),
    (SELECT coalesce(jsonb_agg(jsonb_build_object('date', c.closed_on, 'win', c.win)), '[]')
      FROM public.ul_closed_cycles c WHERE c.account_id = a.id AND c.closed_on <= p_session)
  FROM public.ul_accounts a
  JOIN public.ul_enrollments e ON e.user_id = a.user_id AND e.mode = a.mode AND e.opted_in
  JOIN public.app_users u ON u.id = a.user_id AND u.status = 'active'
  WHERE a.mode = p_mode
    AND EXISTS (SELECT 1 FROM public.ul_daily_nav n WHERE n.account_id = a.id AND n.nav_date = p_session);
$$;

-- Draft, results and publication commit together. False: this session is already published for the same number of accounts.
CREATE OR REPLACE FUNCTION auth_api.ul_publish_run(p_mode text, p_period text, p_session date, p_results jsonb)
RETURNS boolean LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog AS $$
DECLARE run uuid;
BEGIN
  INSERT INTO public.ul_runs(mode, period, session_date, accounts)
    SELECT p_mode, p_period, p_session, count(*) FROM public.ul_daily_nav n
      JOIN public.ul_accounts a ON a.id = n.account_id WHERE a.mode = p_mode AND n.nav_date = p_session
    ON CONFLICT DO NOTHING RETURNING id INTO run;
  IF run IS NULL THEN RETURN false; END IF;
  INSERT INTO public.ul_results(run_id, account_id, user_id, rank, score, twr, max_drawdown, wins, closed)
    SELECT run, a.id, a.user_id, r.rank, r.score, r.twr, r."maxDrawdown", r.wins, r.closed
    FROM jsonb_to_recordset(p_results) AS r(id uuid, rank integer, score double precision, twr double precision,
      "maxDrawdown" double precision, wins integer, closed integer)
    JOIN public.ul_accounts a ON a.id = r.id AND a.mode = p_mode;
  UPDATE public.ul_runs SET status = 'published', published_at = now() WHERE id = run;
  RETURN true;
END;
$$;

REVOKE ALL ON public.ul_enrollments, public.ul_accounts, public.ul_events, public.ul_daily_nav, public.ul_closed_cycles,
  public.ul_runs, public.ul_results, public.ul_job_checkpoints, public.v_ul_consenting, public.v_ul_public_top10
  FROM PUBLIC, options_lab_auth, options_lab_runtime;
GRANT SELECT ON public.ul_enrollments, public.ul_accounts, public.ul_runs, public.v_ul_public_top10 TO options_lab_runtime;
-- Starting cash stays out of reach. FOR UPDATE needs one updatable column, which numbers the events.
GRANT INSERT (user_id, opened_at), UPDATE (event_seq) ON public.ul_accounts TO options_lab_runtime;
-- Append-only: no UPDATE, no DELETE.
GRANT SELECT, INSERT ON public.ul_events, public.ul_daily_nav, public.ul_closed_cycles TO options_lab_runtime;
GRANT SELECT, INSERT, UPDATE ON public.ul_job_checkpoints TO options_lab_runtime;

REVOKE ALL ON FUNCTION auth_api.ul_public_status(text, text), auth_api.ul_my_result(text, text),
  auth_api.ul_set_consent(text, boolean, text), auth_api.ul_job_accounts(text, date, timestamptz, uuid, integer),
  auth_api.ul_job_metrics(text, date), auth_api.ul_publish_run(text, text, date, jsonb)
  FROM PUBLIC, options_lab_auth, options_lab_runtime;
GRANT EXECUTE ON FUNCTION auth_api.ul_public_status(text, text), auth_api.ul_my_result(text, text),
  auth_api.ul_set_consent(text, boolean, text), auth_api.ul_job_accounts(text, date, timestamptz, uuid, integer),
  auth_api.ul_job_metrics(text, date), auth_api.ul_publish_run(text, text, date, jsonb) TO options_lab_runtime;
COMMIT;
