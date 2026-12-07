# SlideShelf

A full-stack **Lecture Slides Management System** built with Next.js (App Router), TypeScript, Tailwind CSS, and Supabase.

Course representatives upload and organize lecture slides once; students browse by level, semester, and course to open or download slides immediately — without logging in or chasing files across group chats.

## Key Features & Access Model

- **Public Student Access:** Students can browse all levels (100–400) and semesters, view lecturer contact details, and open or download slides directly without an account.
- **Course Representative Desk:** Authenticated users with the `COURSE_REP` role can add, edit, and delete courses and upload, replace, or delete lecture slides (`.pdf`, `.ppt`, `.pptx`).
- **Supabase Backend:** Uses Supabase PostgreSQL (`users`, `courses`, `slides`, `login_rate_limits`), Supabase Auth for Course Rep password verification, and a private `lecture-slides` Storage bucket served through short-lived signed URLs.

## Screens & Endpoints

### Pages
- `/` — Landing page
- `/student` — Browse courses by level and semester
- `/student/courses/[courseId]` — Course slide list, lecturer info, and open/download actions
- `/login` — Course Rep sign-in
- `/rep` — Course Rep desk (protected)
- `/rep/upload` — Lecture slide upload form (protected)
- `/rep/courses` — Course creation, editing, and removal (protected)

### API Routes
- `GET /api/slides/open?id=SLIDE_ID&mode=view|download` — Public endpoint that validates the slide ID, looks up metadata, generates a short-lived signed URL, and redirects (`302`, `Cache-Control: no-store`)
- `POST /api/auth/login` — Rate-limited Course Rep sign-in via Supabase Auth
- `GET` / `POST /api/auth/logout` — Invalidates `token_version` and clears the session cookie
- `GET /api/auth/me` — Returns the current validated session

## Security & Architecture Highlights

- **Session & Role Integrity:** Signed HTTP-only `slideshelf_session` JWTs (`jose`, `HS256`) using a required 32+ character `AUTH_SECRET`, with `token_version` and live `public.users.role` revalidation on server checks.
- **Fail-Closed Production Config:** Local demo database fallback (`ENABLE_LOCAL_DEMO_DB="true"`) is blocked outside explicit `NODE_ENV=development` environments.
- **Brute-Force Protection:** Login rate limiting across hashed IP and email identifiers backed by Supabase PostgreSQL RPCs (`check_and_increment_login_rate_limit` / `reset_login_rate_limit`).
- **Upload Validation:** Server-side checks for file size (up to 50 MB; note Vercel serverless payload limits apply unless using direct storage uploads), extension, MIME type, and magic-byte signatures (`%PDF-`, OLE2 `.ppt`, OOXML `.pptx`), stored under UUID server-generated paths.
- **Least-Privilege Supabase Policies:** Row Level Security and function grants restricted to `service_role` in `supabase/schema.sql` and `supabase/migrations/20261206_security_hardening.sql`.
- **Additional Protections:** Open-redirect sanitization (`sanitizeRedirectPath`), strict `path.resolve` containment with `404` on missing local files, `zod` input validation on Server Actions, and HTTP security headers in `next.config.ts`.

## Setup & Run Locally

1. **Install dependencies:**
   ```bash
   npm install
   ```

2. **Configure environment variables:**
   Copy `.env.example` to `.env` and set:
   - `SUPABASE_URL` (and `NEXT_PUBLIC_SUPABASE_URL`)
   - `SUPABASE_SERVICE_ROLE_KEY`
   - `AUTH_SECRET` (32+ random characters, e.g. generated with `openssl rand -base64 32`)

3. **Initialize Supabase:**
   - For a new project, run `supabase/schema.sql` in the **Supabase Dashboard → SQL Editor**.
   - For an existing project, run `supabase/migrations/20261206_security_hardening.sql`.
   - Create Course Rep accounts under **Supabase → Authentication → Users** with matching `COURSE_REP` rows in `public.users`.

4. **Start the dev server:**
   ```bash
   npm run dev
   ```
   Open [http://localhost:3000](http://localhost:3000).

## Scripts

- `npm run dev` — Start Next.js development server
- `npm run build` — Production build
- `npm run lint` — Run ESLint
- `npm test` — Run security test suite (`tests/security.test.ts`)

## Design Direction

- Brand: **SlideShelf**
- Palette: forest shelf green, soft mist atmosphere, warm amber accents
- Type: Bricolage Grotesque (display) + Figtree (UI)
- Motions: rise-in hero copy, shelf slide-in, soft floating week rows
