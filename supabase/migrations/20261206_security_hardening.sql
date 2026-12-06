-- =========================================================
-- SlideShelf — Security Hardening Migration (Phase 1)
-- =========================================================
-- Non-destructive migration. Review and run in Supabase Dashboard -> SQL Editor.
-- Preserves all existing users, courses, slides, and public student slide access.

BEGIN;

-- =========================================================
-- 1. USER SESSION VERSIONING & AUTH SCHEMA CLEANUP
-- =========================================================

ALTER TABLE public.users
  ADD COLUMN IF NOT EXISTS token_version INT NOT NULL DEFAULT 1;

UPDATE public.users
SET token_version = 1
WHERE token_version IS NULL;

-- Supabase-authenticated users do not store password hashes in public.users.
ALTER TABLE public.users
  ALTER COLUMN password_hash DROP NOT NULL;

CREATE OR REPLACE FUNCTION public.bump_user_token_version_on_role_change()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public, pg_temp
AS $$
BEGIN
  IF NEW.role IS DISTINCT FROM OLD.role THEN
    NEW.token_version := COALESCE(OLD.token_version, 1) + 1;
  END IF;

  IF NEW.updated_at IS NOT DISTINCT FROM OLD.updated_at THEN
    NEW.updated_at := pg_catalog.now();
  END IF;

  RETURN NEW;
END;
$$;

REVOKE ALL ON FUNCTION public.bump_user_token_version_on_role_change()
FROM PUBLIC, anon, authenticated;

DROP TRIGGER IF EXISTS trg_users_bump_token_version ON public.users;
CREATE TRIGGER trg_users_bump_token_version
BEFORE UPDATE ON public.users
FOR EACH ROW
EXECUTE FUNCTION public.bump_user_token_version_on_role_change();

-- =========================================================
-- 2. LOGIN RATE LIMIT TABLE & RPCS
-- =========================================================

CREATE TABLE IF NOT EXISTS public.login_rate_limits (
  key TEXT PRIMARY KEY,
  attempts INT NOT NULL DEFAULT 0,
  window_start TIMESTAMPTZ NOT NULL DEFAULT pg_catalog.now(),
  blocked_until TIMESTAMPTZ,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT pg_catalog.now(),
  CONSTRAINT login_rate_limits_attempts_nonnegative CHECK (attempts >= 0),
  CONSTRAINT login_rate_limits_key_length CHECK (pg_catalog.length(key) BETWEEN 1 AND 255)
);

ALTER TABLE public.login_rate_limits ENABLE ROW LEVEL SECURITY;

REVOKE ALL ON TABLE public.login_rate_limits FROM PUBLIC, anon, authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE public.login_rate_limits TO service_role;

DROP POLICY IF EXISTS "Service Role Full Access Login Rate Limits" ON public.login_rate_limits;
CREATE POLICY "Service Role Full Access Login Rate Limits"
  ON public.login_rate_limits
  FOR ALL
  TO service_role
  USING (true)
  WITH CHECK (true);

CREATE OR REPLACE FUNCTION public.check_and_increment_login_rate_limit(
  p_key TEXT,
  p_max_attempts INT,
  p_window_seconds INT,
  p_block_seconds INT
)
RETURNS TABLE(allowed BOOLEAN, remaining INT, retry_after_seconds INT)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public, pg_temp
AS $$
DECLARE
  v_now TIMESTAMPTZ := pg_catalog.now();
  v_row public.login_rate_limits%ROWTYPE;
  v_retry_seconds INT;
BEGIN
  IF p_key IS NULL OR pg_catalog.length(p_key) < 1 OR pg_catalog.length(p_key) > 255 THEN
    RAISE EXCEPTION 'Invalid rate limit key' USING ERRCODE = '22023';
  END IF;
  IF p_max_attempts IS NULL OR p_max_attempts < 1 OR p_max_attempts > 1000 THEN
    RAISE EXCEPTION 'Invalid maximum attempts' USING ERRCODE = '22023';
  END IF;
  IF p_window_seconds IS NULL OR p_window_seconds < 1 OR p_window_seconds > 86400 THEN
    RAISE EXCEPTION 'Invalid rate limit window' USING ERRCODE = '22023';
  END IF;
  IF p_block_seconds IS NULL OR p_block_seconds < 1 OR p_block_seconds > 604800 THEN
    RAISE EXCEPTION 'Invalid block duration' USING ERRCODE = '22023';
  END IF;

  INSERT INTO public.login_rate_limits (key, attempts, window_start, blocked_until, updated_at)
  VALUES (p_key, 0, v_now, NULL, v_now)
  ON CONFLICT (key) DO NOTHING;

  SELECT * INTO v_row
  FROM public.login_rate_limits
  WHERE key = p_key
  FOR UPDATE;

  IF v_row.blocked_until IS NOT NULL AND v_row.blocked_until > v_now THEN
    v_retry_seconds := GREATEST(1, CEIL(EXTRACT(EPOCH FROM (v_row.blocked_until - v_now)))::INT);
    RETURN QUERY SELECT FALSE, 0, v_retry_seconds;
    RETURN;
  END IF;

  IF v_row.window_start + pg_catalog.make_interval(secs => p_window_seconds) <= v_now THEN
    v_row.attempts := 1;
    v_row.window_start := v_now;
    v_row.blocked_until := NULL;
  ELSE
    v_row.attempts := v_row.attempts + 1;
    v_row.blocked_until := NULL;
  END IF;

  IF v_row.attempts > p_max_attempts THEN
    v_row.blocked_until := v_now + pg_catalog.make_interval(secs => p_block_seconds);
    UPDATE public.login_rate_limits
    SET attempts = v_row.attempts,
        window_start = v_row.window_start,
        blocked_until = v_row.blocked_until,
        updated_at = v_now
    WHERE key = p_key;

    RETURN QUERY SELECT FALSE, 0, p_block_seconds;
    RETURN;
  END IF;

  UPDATE public.login_rate_limits
  SET attempts = v_row.attempts,
      window_start = v_row.window_start,
      blocked_until = NULL,
      updated_at = v_now
  WHERE key = p_key;

  RETURN QUERY SELECT TRUE, GREATEST(0, p_max_attempts - v_row.attempts), 0;
END;
$$;

CREATE OR REPLACE FUNCTION public.reset_login_rate_limit(p_key TEXT)
RETURNS VOID
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public, pg_temp
AS $$
BEGIN
  IF p_key IS NULL OR pg_catalog.length(p_key) < 1 OR pg_catalog.length(p_key) > 255 THEN
    RAISE EXCEPTION 'Invalid rate limit key' USING ERRCODE = '22023';
  END IF;

  DELETE FROM public.login_rate_limits WHERE key = p_key;
END;
$$;

CREATE OR REPLACE FUNCTION public.cleanup_expired_login_rate_limits()
RETURNS BIGINT
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public, pg_temp
AS $$
DECLARE
  v_deleted BIGINT;
BEGIN
  DELETE FROM public.login_rate_limits
  WHERE (blocked_until IS NULL AND window_start < pg_catalog.now() - INTERVAL '2 days')
     OR (blocked_until IS NOT NULL AND blocked_until < pg_catalog.now() - INTERVAL '2 days');

  GET DIAGNOSTICS v_deleted = ROW_COUNT;
  RETURN v_deleted;
END;
$$;

REVOKE ALL ON FUNCTION public.check_and_increment_login_rate_limit(TEXT, INT, INT, INT) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.check_and_increment_login_rate_limit(TEXT, INT, INT, INT) TO service_role;

REVOKE ALL ON FUNCTION public.reset_login_rate_limit(TEXT) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.reset_login_rate_limit(TEXT) TO service_role;

REVOKE ALL ON FUNCTION public.cleanup_expired_login_rate_limits() FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.cleanup_expired_login_rate_limits() TO service_role;

-- =========================================================
-- 3. CORE TABLE & STORAGE RLS (SERVICE ROLE ONLY)
-- =========================================================

ALTER TABLE public.users ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.courses ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.slides ENABLE ROW LEVEL SECURITY;

REVOKE ALL ON TABLE public.users, public.courses, public.slides FROM PUBLIC, anon, authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE public.users, public.courses, public.slides TO service_role;

DROP POLICY IF EXISTS "Service Role Full Access Users" ON public.users;
DROP POLICY IF EXISTS "Service Role Full Access Courses" ON public.courses;
DROP POLICY IF EXISTS "Service Role Full Access Slides" ON public.slides;

CREATE POLICY "Service Role Full Access Users" ON public.users FOR ALL TO service_role USING (true) WITH CHECK (true);
CREATE POLICY "Service Role Full Access Courses" ON public.courses FOR ALL TO service_role USING (true) WITH CHECK (true);
CREATE POLICY "Service Role Full Access Slides" ON public.slides FOR ALL TO service_role USING (true) WITH CHECK (true);

-- lecture-slides is a private bucket accessed via signed URLs generated server-side.
DROP POLICY IF EXISTS "Service Role Storage Access" ON storage.objects;
CREATE POLICY "Service Role Storage Access" ON storage.objects
  FOR ALL TO service_role
  USING (bucket_id = 'lecture-slides')
  WITH CHECK (bucket_id = 'lecture-slides');

COMMIT;
