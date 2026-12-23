-- DRAFT, not approved by the owner and not in scripts/migrate.mjs. Refuses a sample whose code version is blank or 'local'.
-- The recorder already refuses to write one; this also stops any other writer.
BEGIN;
SELECT pg_advisory_xact_lock(352001, 10);
ALTER TABLE public.score_samples DROP CONSTRAINT IF EXISTS score_samples_version_known;
ALTER TABLE public.score_samples ADD CONSTRAINT score_samples_version_known CHECK (length(trim(score_version)) > 0 AND score_version <> 'local');
COMMIT;
