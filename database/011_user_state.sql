-- One row per username account: its Paper trades and watchlist. Run by scripts/migrate.mjs after 010_user_accounts.sql.
BEGIN;
SET LOCAL client_min_messages = warning;
CREATE TABLE IF NOT EXISTS public.app_user_state (
  user_id uuid PRIMARY KEY REFERENCES public.app_users(id) ON DELETE CASCADE,
  data jsonb NOT NULL CHECK (jsonb_typeof(data) = 'object'),
  revision integer NOT NULL DEFAULT 1,
  updated_at timestamptz NOT NULL DEFAULT now()
);
REVOKE ALL ON public.app_user_state FROM PUBLIC, options_lab_auth, options_lab_runtime;
GRANT SELECT, INSERT, UPDATE (data, revision, updated_at) ON public.app_user_state TO options_lab_auth;
COMMIT;
