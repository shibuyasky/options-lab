-- This archive may live in a separate database. Its standalone initializer
-- in leaderboardStore.ts also installs these nullable columns.
BEGIN;
SET LOCAL search_path = pg_catalog, public;
SELECT pg_advisory_xact_lock(hashtext('weekly_leaderboard_migration'));
ALTER TABLE IF EXISTS public.weekly_leaderboard_entries
 ADD COLUMN IF NOT EXISTS spot_quote_at timestamptz,
 ADD COLUMN IF NOT EXISTS option_quote_at timestamptz,
 ADD COLUMN IF NOT EXISTS retrieved_at timestamptz,
 ADD COLUMN IF NOT EXISTS gamma double precision,
 ADD COLUMN IF NOT EXISTS theta double precision,
 ADD COLUMN IF NOT EXISTS greeks_source text,
 ADD COLUMN IF NOT EXISTS realtime_feed boolean;
COMMIT;
