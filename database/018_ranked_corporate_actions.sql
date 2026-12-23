-- Ranked Paper rules. Run by scripts/migrate.mjs after 017, on every run. It replaces nothing that 017 creates except one check
-- constraint, and adds no row policy. Until it has run nobody can join, nothing is ranked, no dividend is credited and a split pauses
-- its account. The code looks for ul_names to tell, so everything here commits together.
BEGIN;
SET LOCAL search_path = pg_catalog, public;
SET LOCAL client_min_messages = warning;
SELECT pg_advisory_xact_lock(352001, 10);

-- DIVIDEND: contracts = lots of 100 shares, price_cents = cents for each lot. SPLIT: contracts = new shares for one old share.
-- ADJUST: a special dividend lowered every open strike of the ticker by price_cents.
-- Their kind, strike_cents and expiration only describe the holding: PUT, its entry price or strike, and the effective date.
DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conrelid = 'public.ul_events'::regclass
      AND conname = 'ul_events_type_check' AND pg_get_constraintdef(oid) LIKE '%ADJUST%') THEN
    ALTER TABLE public.ul_events DROP CONSTRAINT IF EXISTS ul_events_type_check;
    ALTER TABLE public.ul_events ADD CONSTRAINT ul_events_type_check
      CHECK (type IN ('STO', 'BTC', 'EXPIRE', 'ASSIGN', 'CALLED', 'DIVIDEND', 'SPLIT', 'ADJUST'));
  END IF;
END $$;

ALTER TABLE public.ul_enrollments ADD COLUMN IF NOT EXISTS renamed_at timestamptz;
-- What the member is told when an account can never be brought forward again. Null for all others.
ALTER TABLE public.ul_accounts ADD COLUMN IF NOT EXISTS paused text;
-- Row security already limits both to the member's own rows. A dividend listed late may correct a closed cycle, never move it.
GRANT UPDATE (paused) ON public.ul_accounts TO options_lab_runtime;
GRANT UPDATE (pnl_cents, win) ON public.ul_closed_cycles TO options_lab_runtime;

-- Case, spaces and dashes do not count, 0 reads as o, and 1 and l read as i. userLeaderboard.ts folds its reserved words the same way.
CREATE OR REPLACE FUNCTION auth_api.ul_name_key(p_name text) RETURNS text
LANGUAGE sql IMMUTABLE SET search_path = pg_catalog AS $$
  SELECT translate(regexp_replace(lower(p_name), '[^a-z0-9]', '', 'g'), '01l', 'oii');
$$;

-- Who holds a public name. A released name waits 7 days for its former owner. No role but the owner can read it.
CREATE TABLE IF NOT EXISTS public.ul_names (
  mode text NOT NULL,
  name_key text NOT NULL,
  user_id uuid NOT NULL REFERENCES public.app_users(id) ON DELETE CASCADE,
  released_at timestamptz,
  PRIMARY KEY (mode, name_key)
);
CREATE INDEX IF NOT EXISTS ul_names_user ON public.ul_names(user_id);
REVOKE ALL ON public.ul_names FROM PUBLIC, options_lab_auth, options_lab_runtime;
-- Of two older names that now read the same, the first to join holds it. The other keeps showing until it is changed.
INSERT INTO public.ul_names(mode, name_key, user_id)
  SELECT e.mode, auth_api.ul_name_key(e.pseudonym), e.user_id FROM public.ul_enrollments e ORDER BY e.enrolled_at
  ON CONFLICT DO NOTHING;

-- Runs inside ul_set_consent, so it binds every release that joins or renames through it. UL003: renamed less than 7 days ago.
CREATE OR REPLACE FUNCTION auth_api.ul_enrollment_rules() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog AS $$
DECLARE key text := auth_api.ul_name_key(NEW.pseudonym);
BEGIN
  IF NOT NEW.opted_in THEN RETURN NEW; END IF;
  IF TG_OP = 'INSERT' THEN
    -- INSERT ... ON CONFLICT also fires this for a row that exists. The UPDATE that follows decides.
    IF EXISTS (SELECT 1 FROM public.ul_enrollments e WHERE e.user_id = NEW.user_id AND e.mode = NEW.mode) THEN RETURN NEW; END IF;
  ELSIF NOT OLD.opted_in THEN
    -- Coming back starts over: only what follows counts.
    NEW.enrolled_at := now();
  ELSIF NEW.pseudonym = OLD.pseudonym THEN
    RETURN NEW;
  ELSE
    IF OLD.renamed_at > now() - interval '7 days' THEN RAISE EXCEPTION 'Renamed recently' USING ERRCODE = 'UL003'; END IF;
    NEW.renamed_at := now();
  END IF;
  -- Taken by a username, a display name or another member: the same answer, so none of them can be told apart.
  IF EXISTS (SELECT 1 FROM public.app_users u WHERE key IN (auth_api.ul_name_key(u.username), auth_api.ul_name_key(u.display_name))) THEN
    RAISE EXCEPTION 'Name not available' USING ERRCODE = '23505';
  END IF;
  INSERT INTO public.ul_names AS n (mode, name_key, user_id) VALUES (NEW.mode, key, NEW.user_id)
    ON CONFLICT (mode, name_key) DO UPDATE SET user_id = excluded.user_id, released_at = NULL
    WHERE n.user_id = excluded.user_id OR n.released_at <= now() - interval '7 days';
  IF NOT FOUND THEN RAISE EXCEPTION 'Name not available' USING ERRCODE = '23505'; END IF;
  UPDATE public.ul_names n SET released_at = now()
    WHERE n.user_id = NEW.user_id AND n.mode = NEW.mode AND n.name_key <> key AND n.released_at IS NULL;
  RETURN NEW;
END;
$$;
DROP TRIGGER IF EXISTS ul_enrollment_rules ON public.ul_enrollments;
CREATE TRIGGER ul_enrollment_rules BEFORE INSERT OR UPDATE ON public.ul_enrollments
  FOR EACH ROW EXECUTE FUNCTION auth_api.ul_enrollment_rules();

-- Every consenting, active member with an account by that session's close, valued for it or not, and when each closed cycle was opened.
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
  JOIN public.app_users u ON u.id = a.user_id AND u.status = 'active'
  WHERE a.mode = p_mode AND a.opened_at <= p_close;
$$;

REVOKE ALL ON FUNCTION auth_api.ul_name_key(text), auth_api.ul_enrollment_rules(),
  auth_api.ul_job_members(text, date, timestamptz) FROM PUBLIC, options_lab_auth, options_lab_runtime;
GRANT EXECUTE ON FUNCTION auth_api.ul_job_members(text, date, timestamptz) TO options_lab_runtime;
COMMIT;
