-- Automated Ranked Paper accounts and their multi-leg positions. Run by scripts/migrate.mjs after 022, on every run: 017 and 018 put
-- their own versions of the three job functions back each time, and those would hand a bot to the members' daily job.
-- Releases that do not know bots keep working: they never see one in that job, and the new columns stay null for people.
BEGIN;
SET LOCAL search_path = pg_catalog, public;
SET LOCAL client_min_messages = warning;
SELECT pg_advisory_xact_lock(352001, 10);

ALTER TABLE public.app_users ADD COLUMN IF NOT EXISTS is_bot boolean NOT NULL DEFAULT false;
ALTER TABLE public.app_users ADD COLUMN IF NOT EXISTS bot_strategy_id text CONSTRAINT app_users_bot_strategy_key UNIQUE;
ALTER TABLE public.app_users ADD COLUMN IF NOT EXISTS bot_strategy_label text;

-- One row holds all legs, so all of them fill or none do. net_cents is signed cash without fees; position_id is the opening row's id.
ALTER TABLE public.ul_events ADD COLUMN IF NOT EXISTS strategy_type text;
ALTER TABLE public.ul_events ADD COLUMN IF NOT EXISTS position_id uuid REFERENCES public.ul_events(id) ON DELETE CASCADE;
ALTER TABLE public.ul_events ADD COLUMN IF NOT EXISTS legs jsonb;
ALTER TABLE public.ul_events ADD COLUMN IF NOT EXISTS net_cents bigint;

DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conrelid = 'public.app_users'::regclass AND conname = 'app_users_bot_check') THEN
    ALTER TABLE public.app_users ADD CONSTRAINT app_users_bot_check
      CHECK (num_nonnulls(bot_strategy_id, bot_strategy_label) = CASE WHEN is_bot THEN 2 ELSE 0 END AND NOT (is_bot AND role = 'owner'));
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conrelid = 'public.ul_events'::regclass
      AND conname = 'ul_events_type_check' AND pg_get_constraintdef(oid) LIKE '%STRAT_OPEN%') THEN
    ALTER TABLE public.ul_events DROP CONSTRAINT IF EXISTS ul_events_type_check;
    -- 018 puts its shorter list back when it does not find ADJUST here.
    ALTER TABLE public.ul_events ADD CONSTRAINT ul_events_type_check
      CHECK (type IN ('STO', 'BTC', 'EXPIRE', 'ASSIGN', 'CALLED', 'DIVIDEND', 'SPLIT', 'ADJUST',
        'STRAT_OPEN', 'STRAT_ADJUST', 'STRAT_CLOSE', 'STRAT_SETTLE'));
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conrelid = 'public.ul_events'::regclass AND conname = 'ul_events_strategy_check') THEN
    ALTER TABLE public.ul_events ADD CONSTRAINT ul_events_strategy_check CHECK (CASE
      WHEN type IN ('STRAT_OPEN', 'STRAT_ADJUST', 'STRAT_CLOSE', 'STRAT_SETTLE') THEN
        num_nulls(strategy_type, position_id, legs, net_cents) = 0
        AND strategy_type IN ('bull_put_spread', 'bear_call_spread', 'bull_call_spread', 'bear_put_spread', 'iron_condor',
          'pmcc_diagonal', 'long_call', 'long_put')
        AND jsonb_typeof(legs) = 'array' AND legs <> '[]'
        AND (type = 'STRAT_OPEN') = (position_id = id)
      ELSE num_nonnulls(strategy_type, position_id, legs, net_cents) = 0 END);
  END IF;
END $$;

-- The newest valuation of each bot account. The bot runner writes it as the owner; a signed-in bot reads its own.
CREATE TABLE IF NOT EXISTS public.ul_bot_status (
  account_id uuid PRIMARY KEY,
  user_id uuid NOT NULL,
  equity_cents bigint NOT NULL,
  cash_cents bigint NOT NULL,
  open_positions integer NOT NULL CHECK (open_positions >= 0),
  -- Null while a bot has read no quote yet. Simulated prices have no name here.
  quote_source text CHECK (quote_source IN ('Tradier', 'Alpaca', 'Yahoo Delayed')),
  marks jsonb NOT NULL DEFAULT '[]' CHECK (jsonb_typeof(marks) = 'array'),
  marked_at timestamptz NOT NULL,
  FOREIGN KEY (account_id, user_id) REFERENCES public.ul_accounts(id, user_id) ON DELETE CASCADE
);
ALTER TABLE public.ul_bot_status ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.ul_bot_status FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS own_rows ON public.ul_bot_status;
CREATE POLICY own_rows ON public.ul_bot_status TO options_lab_runtime
  USING (user_id = (SELECT nullif(current_setting('app.current_user_id', true), '')::uuid))
  WITH CHECK (user_id = (SELECT nullif(current_setting('app.current_user_id', true), '')::uuid));
DROP POLICY IF EXISTS owner_functions ON public.ul_bot_status;
CREATE POLICY owner_functions ON public.ul_bot_status TO CURRENT_USER USING (true) WITH CHECK (true);

-- What each bot has already done on a trade date. A fill and its row commit together, so a second run cannot fill again.
CREATE TABLE IF NOT EXISTS public.bot_run_log (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  bot_username text NOT NULL,
  trade_date date NOT NULL,
  slot_window text NOT NULL,
  action_key text NOT NULL,
  status text NOT NULL,
  summary jsonb NOT NULL DEFAULT '{}',
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (bot_username, trade_date, action_key)
);

REVOKE ALL ON public.ul_bot_status, public.bot_run_log FROM PUBLIC, options_lab_auth, options_lab_runtime;
GRANT SELECT ON public.ul_bot_status TO options_lab_runtime;
DO $$ BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'options_lab_job') THEN
    REVOKE ALL ON public.ul_bot_status, public.bot_run_log FROM options_lab_job;
  END IF;
END $$;

-- The three job functions of 017 and 018, without bots.
CREATE OR REPLACE FUNCTION auth_api.ul_job_accounts(p_mode text, p_session date, p_close timestamptz, p_after uuid, p_limit integer)
RETURNS TABLE(account_id uuid, user_id uuid)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog AS $$
  SELECT a.id, a.user_id FROM public.ul_accounts a
  JOIN public.app_users u ON u.id = a.user_id AND NOT u.is_bot
  WHERE a.mode = p_mode AND a.opened_at <= p_close AND (p_after IS NULL OR a.id > p_after)
    AND NOT EXISTS (SELECT 1 FROM public.ul_daily_nav n WHERE n.account_id = a.id AND n.nav_date = p_session)
  ORDER BY a.id LIMIT p_limit;
$$;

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
  JOIN public.app_users u ON u.id = a.user_id AND u.status = 'active' AND NOT u.is_bot
  WHERE a.mode = p_mode
    AND EXISTS (SELECT 1 FROM public.ul_daily_nav n WHERE n.account_id = a.id AND n.nav_date = p_session);
$$;

CREATE OR REPLACE FUNCTION auth_api.ul_job_members(p_mode text, p_session date, p_close timestamptz)
RETURNS TABLE(account_id uuid, enrolled_at timestamptz, valued boolean, days jsonb, cycles jsonb)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog AS $$
  SELECT a.id, e.enrolled_at,
    EXISTS (SELECT 1 FROM public.ul_daily_nav n WHERE n.account_id = a.id AND n.nav_date = p_session),
    (SELECT coalesce(jsonb_agg(jsonb_build_object('date', n.nav_date, 'nav', n.nav_cents, 'flow', n.flow_cents) ORDER BY n.nav_date), '[]')
      FROM public.ul_daily_nav n WHERE n.account_id = a.id AND n.nav_date <= p_session),
    (SELECT coalesce(jsonb_agg(jsonb_build_object('date', c.closed_on, 'win', c.win, 'opened', o.at)), '[]')
      FROM public.ul_closed_cycles c JOIN public.ul_events o ON o.id = c.cycle_id
      WHERE c.account_id = a.id AND c.closed_on <= p_session)
  FROM public.ul_accounts a
  JOIN public.ul_enrollments e ON e.user_id = a.user_id AND e.mode = a.mode AND e.opted_in
  JOIN public.app_users u ON u.id = a.user_id AND u.status = 'active' AND NOT u.is_bot
  WHERE a.mode = p_mode AND a.opened_at <= p_close;
$$;

-- The last line of defence: migrating again from an older copy of this repository would put the job functions above back without the filter.
CREATE OR REPLACE FUNCTION public.ul_results_people_only() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog AS $$
BEGIN
  IF EXISTS (SELECT 1 FROM public.app_users WHERE id = NEW.user_id AND is_bot) THEN RETURN NULL; END IF;
  RETURN NEW;
END;
$$;
REVOKE ALL ON FUNCTION public.ul_results_people_only() FROM PUBLIC;
CREATE OR REPLACE TRIGGER ul_results_people_only BEFORE INSERT ON public.ul_results
  FOR EACH ROW EXECUTE FUNCTION public.ul_results_people_only();

-- The public list of active bots. It returns no username, no id and no trade. A bot without a valuation still has its starting cash.
CREATE OR REPLACE FUNCTION auth_api.ul_bot_board()
RETURNS TABLE(strategy_id text, strategy_label text, pseudonym text, equity_cents bigint, open_positions integer, quote_source text,
  marked_at timestamptz, opened_at timestamptz, days jsonb, cycles jsonb)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog AS $$
  SELECT u.bot_strategy_id, u.bot_strategy_label, e.pseudonym, coalesce(s.equity_cents, a.starting_cash_cents), coalesce(s.open_positions, 0),
    s.quote_source, s.marked_at, a.opened_at,
    (SELECT coalesce(jsonb_agg(jsonb_build_object('date', n.nav_date, 'nav', n.nav_cents, 'flow', n.flow_cents) ORDER BY n.nav_date), '[]')
      FROM public.ul_daily_nav n WHERE n.account_id = a.id),
    (SELECT coalesce(jsonb_agg(jsonb_build_object('date', c.closed_on, 'win', c.win, 'opened', o.at) ORDER BY c.closed_on), '[]')
      FROM public.ul_closed_cycles c JOIN public.ul_events o ON o.id = c.cycle_id WHERE c.account_id = a.id)
  FROM public.app_users u
  JOIN public.ul_accounts a ON a.user_id = u.id AND a.mode = 'paper'
  JOIN public.ul_enrollments e ON e.user_id = u.id AND e.mode = 'paper' AND e.opted_in
  LEFT JOIN public.ul_bot_status s ON s.account_id = a.id
  WHERE u.is_bot AND u.status = 'active';
$$;

REVOKE ALL ON FUNCTION auth_api.ul_job_accounts(text, date, timestamptz, uuid, integer), auth_api.ul_job_metrics(text, date),
  auth_api.ul_job_members(text, date, timestamptz), auth_api.ul_bot_board() FROM PUBLIC, options_lab_auth, options_lab_runtime;
GRANT EXECUTE ON FUNCTION auth_api.ul_job_accounts(text, date, timestamptz, uuid, integer), auth_api.ul_job_metrics(text, date),
  auth_api.ul_job_members(text, date, timestamptz), auth_api.ul_bot_board() TO options_lab_runtime;
COMMIT;
