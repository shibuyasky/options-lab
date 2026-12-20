-- Username accounts, separate from the Auth0 tenants in public.users. Run by scripts/migrate.mjs after migrate_all.sql.
BEGIN;
SET LOCAL client_min_messages = warning;
CREATE TABLE IF NOT EXISTS public.app_users (
  id uuid PRIMARY KEY,
  username text NOT NULL CONSTRAINT app_users_username_key UNIQUE CHECK (username ~ '^[a-z0-9_.-]{3,24}$'),
  display_name text NOT NULL CHECK (char_length(display_name) BETWEEN 2 AND 60),
  email text CONSTRAINT app_users_email_key UNIQUE CHECK (email = lower(email)),
  password_hash text NOT NULL CHECK (password_hash LIKE 'scrypt$%'),
  role text NOT NULL DEFAULT 'member' CHECK (role IN ('owner', 'member')),
  status text NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'disabled')),
  created_at timestamptz NOT NULL DEFAULT now(),
  last_login_at timestamptz,
  login_count integer NOT NULL DEFAULT 0
);
CREATE TABLE IF NOT EXISTS public.app_sessions (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL REFERENCES public.app_users(id) ON DELETE CASCADE,
  token_hash text NOT NULL UNIQUE CHECK (token_hash ~ '^[a-f0-9]{64}$'),
  created_at timestamptz NOT NULL DEFAULT now(),
  expires_at timestamptz NOT NULL,
  revoked_at timestamptz,
  user_agent text CHECK (char_length(user_agent) <= 200)
);
CREATE INDEX IF NOT EXISTS app_sessions_user ON public.app_sessions(user_id) WHERE revoked_at IS NULL;
-- Only the sign-in role may read password hashes. The workspace role gets nothing.
REVOKE ALL ON public.app_users, public.app_sessions FROM PUBLIC, options_lab_auth, options_lab_runtime;
GRANT SELECT, INSERT, UPDATE (status, last_login_at, login_count) ON public.app_users TO options_lab_auth;
GRANT SELECT, INSERT, UPDATE (revoked_at) ON public.app_sessions TO options_lab_auth;
COMMIT;
