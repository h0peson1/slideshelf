
-- =========================================================
-- SlideShelf — Supabase Database & Storage Setup
-- =========================================================
-- Run this script in the Supabase Dashboard -> SQL Editor

-- 1. Create Users Table
CREATE TABLE IF NOT EXISTS public.users (
  id TEXT PRIMARY KEY DEFAULT ('usr_' || substr(md5(random()::text), 1, 16)),
  name TEXT NOT NULL,
  email TEXT UNIQUE NOT NULL,
  password_hash TEXT,
  role TEXT NOT NULL DEFAULT 'STUDENT' CHECK (role IN ('STUDENT', 'COURSE_REP')),
  token_version INT NOT NULL DEFAULT 1,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

ALTER TABLE public.users ADD COLUMN IF NOT EXISTS token_version INT NOT NULL DEFAULT 1;
ALTER TABLE public.users ALTER COLUMN password_hash DROP NOT NULL;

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

REVOKE ALL ON FUNCTION public.bump_user_token_version_on_role_change() FROM PUBLIC, anon, authenticated;

DROP TRIGGER IF EXISTS trg_users_bump_token_version ON public.users;
CREATE TRIGGER trg_users_bump_token_version
BEFORE UPDATE ON public.users
FOR EACH ROW
EXECUTE FUNCTION public.bump_user_token_version_on_role_change();

-- 2. Create Courses Table
CREATE TABLE IF NOT EXISTS public.courses (
  id TEXT PRIMARY KEY DEFAULT ('c_' || substr(md5(random()::text), 1, 16)),
  code TEXT UNIQUE NOT NULL,
  title TEXT NOT NULL,
  level INT NOT NULL CHECK (level IN (100, 200, 300, 400)),
  semester INT NOT NULL CHECK (semester IN (1, 2)),
  lecturer_name TEXT,
  lecturer_email TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- Ensure columns exist for existing database installations
ALTER TABLE public.courses ADD COLUMN IF NOT EXISTS lecturer_name TEXT;
ALTER TABLE public.courses ADD COLUMN IF NOT EXISTS lecturer_email TEXT;

CREATE INDEX IF NOT EXISTS idx_courses_level_sem ON public.courses (level, semester);

-- 3. Create Slides Table
CREATE TABLE IF NOT EXISTS public.slides (
  id TEXT PRIMARY KEY DEFAULT ('s_' || substr(md5(random()::text), 1, 16)),
  course_id TEXT NOT NULL REFERENCES public.courses(id) ON DELETE CASCADE,
  title TEXT NOT NULL,
  week INT NOT NULL CHECK (week >= 1 AND week <= 16),
  file_name TEXT NOT NULL,
  file_type TEXT NOT NULL CHECK (file_type IN ('PDF', 'PPT', 'PPTX')),
  file_size TEXT NOT NULL,
  file_size_bytes BIGINT NOT NULL,
  storage_path TEXT NOT NULL,
  uploaded_by_id TEXT NOT NULL REFERENCES public.users(id),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_slides_course_week ON public.slides (course_id, week);
CREATE INDEX IF NOT EXISTS idx_slides_uploaded_by ON public.slides (uploaded_by_id);

-- 4. Enable Row Level Security (RLS) & restrict privileges to service_role
ALTER TABLE public.users ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.courses ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.slides ENABLE ROW LEVEL SECURITY;

REVOKE ALL ON TABLE public.users, public.courses, public.slides FROM PUBLIC, anon, authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE public.users, public.courses, public.slides TO service_role;

-- Allow service-role (backend) full access only
DROP POLICY IF EXISTS "Service Role Full Access Users" ON public.users;
DROP POLICY IF EXISTS "Service Role Full Access Courses" ON public.courses;
DROP POLICY IF EXISTS "Service Role Full Access Slides" ON public.slides;

CREATE POLICY "Service Role Full Access Users" ON public.users FOR ALL TO service_role USING (true) WITH CHECK (true);
CREATE POLICY "Service Role Full Access Courses" ON public.courses FOR ALL TO service_role USING (true) WITH CHECK (true);
CREATE POLICY "Service Role Full Access Slides" ON public.slides FOR ALL TO service_role USING (true) WITH CHECK (true);

-- 5. Storage Bucket Creation (Private Bucket: lecture-slides)
-- You can create this through the Supabase Dashboard -> Storage -> New Bucket ('lecture-slides', Private),
-- or run the following:
INSERT INTO storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
VALUES (
  'lecture-slides',
  'lecture-slides',
  false, -- private bucket
  52428800, -- 50MB
  ARRAY['application/pdf', 'application/vnd.ms-powerpoint', 'application/vnd.openxmlformats-officedocument.presentationml.presentation', 'application/octet-stream']
)
ON CONFLICT (id) DO NOTHING;

-- Storage RLS: Restrict direct client access so signed URLs must be used
DROP POLICY IF EXISTS "Service Role Storage Access" ON storage.objects;
CREATE POLICY "Service Role Storage Access" ON storage.objects
FOR ALL TO service_role USING (bucket_id = 'lecture-slides') WITH CHECK (bucket_id = 'lecture-slides');

-- 5b. Login Rate Limits (Shared Serverless Store)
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

-- 6. Initial Seed Data (Users & Courses)
-- Default passwords are: password123 (bcrypt hashed)
INSERT INTO public.users (id, name, email, password_hash, role)
VALUES
  ('usr_rep_1', 'Alex Vance (Course Rep)', 'rep@university.edu', '$2b$10$tZ2zVqZkH3c1eG8gP0yVb.Jm8w/4QpUfxz5lX5I0uK0h5JzQ7/9i.', 'COURSE_REP'),
  ('usr_stu_1', 'Sam Jordan', 'student@university.edu', '$2b$10$tZ2zVqZkH3c1eG8gP0yVb.Jm8w/4QpUfxz5lX5I0uK0h5JzQ7/9i.', 'STUDENT')
ON CONFLICT (email) DO NOTHING;

INSERT INTO public.courses (id, code, title, level, semester)
VALUES
  ('c_cs201', 'CS 201', 'Data Structures', 200, 1),
  ('c_cs205', 'CS 205', 'Database Systems', 200, 1),
  ('c_cs214', 'CS 214', 'Computer Networks', 200, 2),
  ('c_cs101', 'CS 101', 'Introduction to Computing', 100, 1),
  ('c_cs110', 'CS 110', 'Programming Fundamentals', 100, 2),
  ('c_cs301', 'CS 301', 'Operating Systems', 300, 1),
  ('c_cs320', 'CS 320', 'Software Engineering', 300, 2),
  ('c_cs410', 'CS 410', 'Distributed Systems', 400, 1)
ON CONFLICT (code) DO NOTHING;
