-- Only the leaderboard job may publish a ranking. Opt-in: `npm run db:migrate -- --job-role`, and every later run repeats it, because
-- 017 grants ul_publish_run to the site's role again. Order: create the role, set JOB_DATABASE_URL and deploy, then run this.
-- Without JOB_DATABASE_URL the job publishes as the site's role, which this ends: values are still recorded, but no new board appears.
--   CREATE ROLE options_lab_job LOGIN PASSWORD '...';   -- in SQL: a role made in the Neon console joins neon_superuser and is refused here.
BEGIN;
SET LOCAL search_path = pg_catalog, public;
SELECT pg_advisory_xact_lock(352001, 10);
DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_roles r WHERE r.rolname = 'options_lab_job' AND r.rolcanlogin
      AND NOT (r.rolsuper OR r.rolbypassrls OR r.rolcreaterole OR r.rolcreatedb OR r.rolreplication)
      AND NOT EXISTS (SELECT 1 FROM pg_auth_members m WHERE m.member = r.oid)) THEN
    RAISE EXCEPTION 'Provision options_lab_job as an unprivileged LOGIN role without memberships before running 019';
  END IF;
END $$;
REVOKE ALL ON FUNCTION auth_api.ul_publish_run(text, text, date, jsonb) FROM PUBLIC, options_lab_auth, options_lab_runtime;
GRANT USAGE ON SCHEMA auth_api TO options_lab_job;
GRANT EXECUTE ON FUNCTION auth_api.ul_publish_run(text, text, date, jsonb) TO options_lab_job;
COMMIT;
