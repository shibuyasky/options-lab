-- Which code scored a sample: the commit the weekly job ran. The analysis must never pool two versions of the score.
-- Required, so code that does not record it cannot store a sample. Run it before the first sample; on a table with rows it fails and changes nothing.
BEGIN;
SELECT pg_advisory_xact_lock(352001, 10);
ALTER TABLE public.score_samples ADD COLUMN IF NOT EXISTS score_version text NOT NULL;
COMMIT;
