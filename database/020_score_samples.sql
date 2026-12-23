-- Evidence for Wheel Score v2: 50 contracts a week drawn at random from everything the weekly scan scored, settled at expiration.
-- Only the weekly GitHub job reads or writes it, as the owner. The site has no access, so it can never appear among the public Picks.
BEGIN;
SELECT pg_advisory_xact_lock(352001, 10);
CREATE TABLE IF NOT EXISTS public.score_samples (
  week_start date NOT NULL,
  draw smallint NOT NULL,
  strategy text NOT NULL CHECK (strategy IN ('csp', 'cc')),
  stratum smallint NOT NULL CHECK (stratum BETWEEN 1 AND 5), -- fifth of that week's v2 scores, 5 the highest
  weight double precision NOT NULL CHECK (weight >= 1),      -- scored contracts this row stands for
  ticker text NOT NULL,
  strike double precision NOT NULL,
  expiration_date date NOT NULL,
  dte integer NOT NULL,
  bid double precision NOT NULL,
  ask double precision NOT NULL,
  stock_price double precision NOT NULL,
  delta double precision NOT NULL,
  delta_source text NOT NULL,
  iv_pct double precision,
  volume double precision,
  open_interest double precision,
  days_to_er integer,
  wheel_score double precision NOT NULL,                     -- v2
  old_score double precision NOT NULL,                       -- the strict gate's score, from the bid
  annualized_yield_pct double precision NOT NULL,            -- from the bid
  source text NOT NULL CHECK (source <> 'Sample Snapshot'),
  entry_at timestamptz NOT NULL,
  exit_stock_price double precision,
  profit_per_contract double precision,                      -- sold at the bid, held to expiration
  roc_pct double precision,
  settled_at timestamptz,
  PRIMARY KEY (week_start, draw)
);
DO $$ DECLARE r text; BEGIN
  REVOKE ALL ON public.score_samples FROM PUBLIC;
  FOREACH r IN ARRAY ARRAY['options_lab_auth', 'options_lab_runtime', 'options_lab_job'] LOOP
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = r) THEN EXECUTE format('REVOKE ALL ON public.score_samples FROM %I', r); END IF;
  END LOOP;
END $$;
COMMIT;
