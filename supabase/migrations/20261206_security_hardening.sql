-- =========================================================
-- SlideShelf — Security Hardening Migration (Phase 1)
-- =========================================================
-- Safe, non-destructive migration. Review and run in Supabase SQL Editor.

-- 1. Add token_version for session invalidation on logout / role change
ALTER TABLE public.users
  ADD COLUMN IF NOT EXISTS token_version INT NOT NULL DEFAULT 1;

ALTER TABLE public.users
  ALTER COLUMN password_hash SET DEFAULT '!supabase-auth';

-- Automatically increment token_version and updated_at whenever a user's role changes
CREATE OR REPLACE FUNCTION public.bump_user_token_version_on_role_change()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
BEGIN
  IF NEW.role IS DISTINCT FROM OLD.role THEN
    NEW.token_version := COALESCE(OLD.token_version, 1) + 1;
  END IF;
  NEW.updated_at := NOW();
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_users_bump_token_version ON public.users;
CREATE TRIGGER trg_users_bump_token_version
BEFORE UPDATE ON public.users
FOR EACH ROW
EXECUTE FUNCTION public.bump_user_token_version_on_role_change();

-- 2. Shared serverless-compatible login rate limit table
CREATE TABLE IF NOT EXISTS public.login_rate_limits (
  key TEXT PRIMARY KEY,
  attempts INT NOT NULL DEFAULT 0,
  window_start TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  blocked_until TIMESTAMPTZ,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

ALTER TABLE public.login_rate_limits ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "Service Role Full Access Login Rate Limits" ON public.login_rate_limits;
CREATE POLICY "Service Role Full Access Login Rate Limits"
  ON public.login_rate_limits
  FOR ALL
  TO service_role
  USING (true)
  WITH CHECK (true);

-- Atomic check-and-increment rate-limit RPC (service_role only)
CREATE OR REPLACE FUNCTION public.check_and_increment_login_rate_limit(
  p_key TEXT,
  p_max_attempts INT,
  p_window_seconds INT,
  p_block_seconds INT
)
RETURNS TABLE(allowed BOOLEAN, remaining INT, retry_after_seconds INT)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_now TIMESTAMPTZ := NOW();
  v_row public.login_rate_limits%ROWTYPE;
BEGIN
  INSERT INTO public.login_rate_limits (key, attempts, window_start, blocked_until, updated_at)
  VALUES (p_key, 0, v_now, NULL, v_now)
  ON CONFLICT (key) DO NOTHING;

  SELECT * INTO v_row
  FROM public.login_rate_limits
  WHERE key = p_key
  FOR UPDATE;

  IF v_row.blocked_until IS NOT NULL AND v_row.blocked_until > v_now THEN
    RETURN QUERY SELECT
      FALSE,
      0,
      GREATEST(1, CEIL(EXTRACT(EPOCH FROM (v_row.blocked_until - v_now)))::INT);
    RETURN;
  END IF;

  IF v_row.window_start + make_interval(secs => p_window_seconds) <= v_now THEN
    v_row.attempts := 1;
    v_row.window_start := v_now;
    v_row.blocked_until := NULL;
  ELSE
    v_row.attempts := v_row.attempts + 1;
    IF v_row.attempts > p_max_attempts THEN
      v_row.blocked_until := v_now + make_interval(secs => p_block_seconds);
      UPDATE public.login_rate_limits
      SET attempts = v_row.attempts,
          blocked_until = v_row.blocked_until,
          updated_at = v_now
      WHERE key = p_key;

      RETURN QUERY SELECT FALSE, 0, p_block_seconds;
      RETURN;
    END IF;
  END IF;

  UPDATE public.login_rate_limits
  SET attempts = v_row.attempts,
      window_start = v_row.window_start,
      blocked_until = v_row.blocked_until,
      updated_at = v_now
  WHERE key = p_key;

  RETURN QUERY SELECT TRUE, GREATEST(0, p_max_attempts - v_row.attempts), 0;
END;
$$;

CREATE OR REPLACE FUNCTION public.reset_login_rate_limit(p_key TEXT)
RETURNS VOID
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
BEGIN
  DELETE FROM public.login_rate_limits WHERE key = p_key;
END;
$$;

REVOKE ALL ON FUNCTION public.check_and_increment_login_rate_limit(TEXT, INT, INT, INT) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.check_and_increment_login_rate_limit(TEXT, INT, INT, INT) TO service_role;

REVOKE ALL ON FUNCTION public.reset_login_rate_limit(TEXT) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.reset_login_rate_limit(TEXT) TO service_role;

-- 3. Re-assert least-privilege RLS policies on core tables and storage
ALTER TABLE public.users ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.courses ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.slides ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "Service Role Full Access Users" ON public.users;
DROP POLICY IF EXISTS "Service Role Full Access Courses" ON public.courses;
DROP POLICY IF EXISTS "Service Role Full Access Slides" ON public.slides;

CREATE POLICY "Service Role Full Access Users" ON public.users FOR ALL TO service_role USING (true) WITH CHECK (true);
CREATE POLICY "Service Role Full Access Courses" ON public.courses FOR ALL TO service_role USING (true) WITH CHECK (true);
CREATE POLICY "Service Role Full Access Slides" ON public.slides FOR ALL TO service_role USING (true) WITH CHECK (true);

DROP POLICY IF EXISTS "Service Role Storage Access" ON storage.objects;
CREATE POLICY "Service Role Storage Access" ON storage.objects
FOR ALL TO service_role USING (bucket_id = 'lecture-slides') WITH CHECK (bucket_id = 'lecture-slides');
