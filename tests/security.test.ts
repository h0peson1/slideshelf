import { describe, it, beforeEach, after } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { NextRequest } from "next/server";

import { getAuthSecret, getAuthSecretBytes, isLocalDemoModeAllowed } from "@/lib/env";
import { signSessionJwt, verifySessionToken, SESSION_COOKIE_NAME } from "@/lib/session-token";
import { validateSessionAgainstDb, destroySession } from "@/lib/auth";
import { sanitizeRedirectPath } from "@/lib/redirect";
import {
  validateSlideFile,
  generateStoragePath,
  getSignedSlideUrl,
  verifyLocalStorageToken,
} from "@/lib/storage";
import {
  checkLoginRateLimit,
  clearMemoryRateLimitsForTesting,
} from "@/lib/rate-limit";
import { assertSupabaseConfigured, isSupabaseConfigured } from "@/lib/supabase";
import { db } from "@/lib/db";
import { POST as loginPost } from "@/app/api/auth/login/route";
import { GET as serveGet } from "@/app/api/storage/serve/route";
import { GET as openSlideGet } from "@/app/api/slides/open/route";
import { middleware } from "@/middleware";
import { addCourse, updateCourse, deleteCourse } from "@/app/actions/courses";
import {
  uploadSlide,
  deleteSlide,
  getSlideSignedUrl,
} from "@/app/actions/slides";

const STRONG_TEST_SECRET = "test-only-strong-auth-secret-32-chars-minimum-ok";
const TEST_COOKIE_JAR = (
  globalThis as unknown as { __slideshelf_test_cookies: Map<string, string> }
).__slideshelf_test_cookies;

const tempDirs: string[] = [];

function createTempStorageDir(): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "slideshelf-sec-test-"));
  tempDirs.push(dir);
  return dir;
}

function resetInMemoryDb() {
  (globalThis as unknown as { __slideshelf_db?: unknown }).__slideshelf_db = undefined;
}

function createFakePdfBuffer(body = "Lecture 1"): Buffer {
  return Buffer.from(`%PDF-1.4\n% ${body}\n%%EOF`);
}

function createFakePptBuffer(): Buffer {
  return Buffer.from([0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1, 0x00, 0x00]);
}

function createFakePptxBuffer(): Buffer {
  return Buffer.concat([
    Buffer.from([0x50, 0x4b, 0x03, 0x04, 0x14, 0x00, 0x00, 0x00]),
    Buffer.from("[Content_Types].xml"),
    Buffer.from("ppt/presentation.xml"),
  ]);
}

function withMutableEnv(overrides: Record<string, string | undefined>) {
  const previous: Record<string, string | undefined> = {};
  for (const [k, v] of Object.entries(overrides)) {
    previous[k] = process.env[k];
    if (v === undefined) {
      delete process.env[k];
    } else {
      process.env[k] = v;
    }
  }
  return () => {
    for (const [k, v] of Object.entries(previous)) {
      if (v === undefined) {
        delete process.env[k];
      } else {
        process.env[k] = v;
      }
    }
  };
}

after(() => {
  for (const dir of tempDirs) {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

describe("SlideShelf Security Hardening Suite", () => {
  let restoreEnv: (() => void) | null = null;

  beforeEach(() => {
    TEST_COOKIE_JAR.clear();
    clearMemoryRateLimitsForTesting();
    resetInMemoryDb();
    if (restoreEnv) {
      restoreEnv();
      restoreEnv = null;
    }
    const tempDir = createTempStorageDir();
    restoreEnv = withMutableEnv({
      NODE_ENV: "development",
      VERCEL: undefined,
      AWS_LAMBDA_FUNCTION_NAME: undefined,
      ENABLE_LOCAL_DEMO_DB: "true",
      SLIDESHELF_LOCAL_STORAGE_DIR: tempDir,
      AUTH_SECRET: STRONG_TEST_SECRET,
      SUPABASE_URL: undefined,
      NEXT_PUBLIC_SUPABASE_URL: undefined,
      SUPABASE_SERVICE_ROLE_KEY: undefined,
      NEXT_PUBLIC_APP_URL: "http://localhost:3000",
    });
  });

  it("Scenario 5: Missing or weak AUTH_SECRET in production fails securely", async () => {
    const restoreProd = withMutableEnv({
      NODE_ENV: "production",
      AUTH_SECRET: undefined,
      ENABLE_LOCAL_DEMO_DB: undefined,
    });
    try {
      assert.throws(() => getAuthSecret(), /AUTH_SECRET/);
      assert.throws(() => getAuthSecretBytes(), /AUTH_SECRET/);

      const req = new NextRequest("http://localhost:3000/api/auth/login", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          email: "rep@university.edu",
          password: "password123",
        }),
      });
      const res = await loginPost(req);
      assert.equal(res.status, 500);

      const mwRes = await middleware(new NextRequest("http://localhost:3000/rep"));
      assert.equal(mwRes.status, 500);
    } finally {
      restoreProd();
    }
  });

  it("Rejects known placeholder AUTH_SECRET values in production", () => {
    const restoreProd = withMutableEnv({
      NODE_ENV: "production",
      AUTH_SECRET: "your-super-secret-auth-key-change-this-in-production",
    });
    try {
      assert.throws(() => getAuthSecret(), /placeholder/i);
    } finally {
      restoreProd();
    }
  });

  it("Separates session JWTs from storage access tokens", async () => {
    const tokenUrl = await getSignedSlideUrl(
      "slides/level-200/semester-1/cs-201/week-01/demo.pdf",
      "demo.pdf",
      "view",
    );
    const token = new URL(tokenUrl).searchParams.get("token")!;
    assert.ok(await verifyLocalStorageToken(token));
    assert.equal(await verifySessionToken(token), null);
  });

  it("Scenario 6 & 7: Missing Supabase config and demo credentials are denied in production", async () => {
    const restoreProd = withMutableEnv({
      NODE_ENV: "production",
      ENABLE_LOCAL_DEMO_DB: "true", // Even if toggled on, production must ignore it
      SUPABASE_URL: undefined,
      NEXT_PUBLIC_SUPABASE_URL: undefined,
      SUPABASE_SERVICE_ROLE_KEY: undefined,
    });
    try {
      assert.equal(isLocalDemoModeAllowed(), false);
      assert.equal(isSupabaseConfigured(), false);
      assert.throws(() => assertSupabaseConfigured(), /SUPABASE_URL/);
      await assert.rejects(() => db.user.findUnique({ where: { email: "rep@university.edu" } }));

      const req = new NextRequest("http://localhost:3000/api/auth/login", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          email: "rep@university.edu",
          password: "password123",
          role: "rep",
        }),
      });
      const res = await loginPost(req);
      assert.equal(res.status, 503);
      assert.equal(TEST_COOKIE_JAR.has(SESSION_COOKIE_NAME), false);
    } finally {
      restoreProd();
    }
  });

  it("Scenario 8: Repeated login attempts are rate limited with HTTP 429", async () => {
    for (let i = 0; i < 5; i++) {
      const req = new NextRequest("http://localhost:3000/api/auth/login", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "x-forwarded-for": "203.0.113.42",
        },
        body: JSON.stringify({
          email: "rep@university.edu",
          password: "wrong-password",
          role: "rep",
        }),
      });
      const res = await loginPost(req);
      assert.equal(res.status, 401);
    }

    const blockedReq = new NextRequest("http://localhost:3000/api/auth/login", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "x-forwarded-for": "203.0.113.42",
      },
      body: JSON.stringify({
        email: "rep@university.edu",
        password: "password123",
        role: "rep",
      }),
    });
    const blockedRes = await loginPost(blockedReq);
    assert.equal(blockedRes.status, 429);
    assert.ok(blockedRes.headers.get("Retry-After"));
  });

  it("Rate limiter uses Supabase shared RPC when provided", async () => {
    const rpcCalls: string[] = [];
    const mockClient = {
      async rpc(fn: string) {
        rpcCalls.push(fn);
        return {
          data: [{ allowed: false, remaining: 0, retry_after_seconds: 600 }],
          error: null,
        };
      },
    };
    const result = await checkLoginRateLimit("198.51.100.1", "rep@university.edu", {
      client: mockClient,
    });
    assert.equal(result.allowed, false);
    assert.equal(result.retryAfterSeconds, 600);
    assert.deepEqual(rpcCalls, ["check_and_increment_login_rate_limit"]);
  });

  it("Scenario 9: External and malformed login redirects are rejected", () => {
    assert.equal(sanitizeRedirectPath("/rep"), "/rep");
    assert.equal(sanitizeRedirectPath("/rep/upload?course=c_cs201"), "/rep/upload?course=c_cs201");
    assert.equal(sanitizeRedirectPath("https://evil.com"), "/rep");
    assert.equal(sanitizeRedirectPath("//evil.com"), "/rep");
    assert.equal(sanitizeRedirectPath("/\\evil.com"), "/rep");
    assert.equal(sanitizeRedirectPath("/%2f/evil.com"), "/rep");
    assert.equal(sanitizeRedirectPath("javascript:alert(1)"), "/rep");
    assert.equal(sanitizeRedirectPath("data:text/html,<script>"), "/rep");
    assert.equal(sanitizeRedirectPath("/login"), "/rep");
    assert.equal(sanitizeRedirectPath("/api/auth/logout"), "/rep");
    assert.equal(sanitizeRedirectPath(null), "/rep");
  });

  it("Scenario 10: Invalid files disguised as PDF/PPT/PPTX are rejected", () => {
    const fakePdf = Buffer.from("<script>alert(1)</script>");
    const res1 = validateSlideFile("notes.pdf", "application/pdf", fakePdf.length, fakePdf);
    assert.equal(res1.valid, false);

    // Valid PDF magic bytes but wrong MIME type
    const realPdf = createFakePdfBuffer();
    const res2 = validateSlideFile("notes.pdf", "text/html", realPdf.length, realPdf);
    assert.equal(res2.valid, false);

    // Arbitrary ZIP disguised as PPTX (missing [Content_Types].xml and ppt/)
    const fakeZip = Buffer.from([0x50, 0x4b, 0x03, 0x04, ...Array(32).fill(0x41)]);
    const res3 = validateSlideFile(
      "slides.pptx",
      "application/vnd.openxmlformats-officedocument.presentationml.presentation",
      fakeZip.length,
      fakeZip,
    );
    assert.equal(res3.valid, false);

    // Legitimate PDF, PPT, and PPTX pass
    assert.equal(
      validateSlideFile("../../evil.pdf", "application/pdf", realPdf.length, realPdf).valid,
      true,
    );
    const ppt = createFakePptBuffer();
    assert.equal(
      validateSlideFile("deck.ppt", "application/vnd.ms-powerpoint", ppt.length, ppt).valid,
      true,
    );
    const pptx = createFakePptxBuffer();
    assert.equal(
      validateSlideFile(
        "deck.pptx",
        "application/vnd.openxmlformats-officedocument.presentationml.presentation",
        pptx.length,
        pptx,
      ).valid,
      true,
    );

    // Server-side storage path strips client filename entirely
    const storagePath = generateStoragePath(200, 1, "CS 201", 1, "../../etc/passwd.pdf");
    assert.equal(storagePath.includes("passwd"), false);
    assert.equal(storagePath.includes(".."), false);
    assert.ok(storagePath.endsWith(".pdf"));
  });

  it("Scenario 11: Missing slide file returns HTTP 404 (not fabricated PDF)", async () => {
    const url = await getSignedSlideUrl(
      "slides/level-200/semester-1/cs-201/week-01/does-not-exist.pdf",
      "missing.pdf",
      "view",
    );
    const req = new NextRequest(url);
    const res = await serveGet(req);
    assert.equal(res.status, 404);
  });

  it("Blocks path traversal on storage serve endpoint", async () => {
    const url = await getSignedSlideUrl(
      "../../package.json",
      "package.json.pdf",
      "view",
    );
    const res = await serveGet(new NextRequest(url));
    assert.equal(res.status, 403);
  });

  it("Scenario 1, 2, 3, 4: Student public access vs Course Rep global management", async () => {
    // Seed local demo DB and fetch a seeded slide
    const seededSlides = await db.slide.findMany({ where: { courseId: "c_cs201" } });
    assert.ok(seededSlides.length > 0);
    const slideId = seededSlides[0].id;

    // Scenario 1: Unauthenticated student can open/download a public slide via /api/slides/open
    const publicLink = await getSlideSignedUrl(slideId, "view");
    assert.equal(publicLink.success, true);
    assert.equal(publicLink.url, `/api/slides/open?id=${encodeURIComponent(slideId)}&mode=view`);

    const openRes = await openSlideGet(
      new NextRequest(`http://localhost:3000/api/slides/open?id=${encodeURIComponent(slideId)}`),
    );
    assert.equal(openRes.status, 302);
    assert.equal(openRes.headers.get("Cache-Control"), "no-store");
    const redirectLocation = openRes.headers.get("Location") ?? "";
    assert.ok(redirectLocation.includes("/api/storage/serve?token="));

    const badOpenRes = await openSlideGet(
      new NextRequest("http://localhost:3000/api/slides/open?id=../bad"),
    );
    assert.equal(badOpenRes.status, 400);

    const missingOpenRes = await openSlideGet(
      new NextRequest("http://localhost:3000/api/slides/open?id=nonexistent_slide_id"),
    );
    assert.equal(missingOpenRes.status, 404);

    // Scenario 2: Student session cannot upload a slide
    const studentToken = await signSessionJwt({
      id: "usr_stu_1",
      name: "Sam Jordan",
      email: "student@university.edu",
      role: "STUDENT",
      tokenVersion: 1,
    });
    TEST_COOKIE_JAR.set(SESSION_COOKIE_NAME, studentToken);

    const pdfBytes = createFakePdfBuffer("Week 9");
    const uploadFd = new FormData();
    uploadFd.append("courseId", "c_cs201");
    uploadFd.append("title", "Unauthorized Upload");
    uploadFd.append("week", "9");
    uploadFd.append(
      "file",
      new File([new Uint8Array(pdfBytes)], "week9.pdf", { type: "application/pdf" }),
    );
    const studentUploadRes = await uploadSlide(uploadFd);
    assert.equal(studentUploadRes.success, false);
    assert.match(studentUploadRes.error ?? "", /Unauthorized/);

    // Scenario 3: Student session cannot delete a slide
    const studentDeleteRes = await deleteSlide(slideId);
    assert.equal(studentDeleteRes.success, false);
    assert.match(studentDeleteRes.error ?? "", /Unauthorized/);

    // Scenario 4: Authenticated Course Rep can manage any course and upload/delete slides
    const repToken = await signSessionJwt({
      id: "usr_rep_1",
      name: "Alex Vance (Course Rep)",
      email: "rep@university.edu",
      role: "COURSE_REP",
      tokenVersion: 1,
    });
    TEST_COOKIE_JAR.set(SESSION_COOKIE_NAME, repToken);

    const createCourseRes = await addCourse({
      code: "CS 499",
      title: "Security Engineering",
      level: 400,
      semester: 2,
      lecturerEmail: "prof@university.edu",
    });
    assert.equal(createCourseRes.success, true);
    const createdCourseId = createCourseRes.course!.id;

    const updateCourseRes = await updateCourse(createdCourseId, {
      title: "Application Security Engineering",
    });
    assert.equal(updateCourseRes.success, true);

    const repUploadFd = new FormData();
    repUploadFd.append("courseId", createdCourseId);
    repUploadFd.append("title", "Threat Modeling");
    repUploadFd.append("week", "1");
    repUploadFd.append(
      "file",
      new File([new Uint8Array(pdfBytes)], "threat-modeling.pdf", {
        type: "application/pdf",
      }),
    );
    const repUploadRes = await uploadSlide(repUploadFd);
    assert.equal(repUploadRes.success, true);
    const uploadedSlideId = repUploadRes.slide!.id;

    // Uploaded slide is publicly accessible to students without session
    await destroySession();
    const studentViewNew = await getSlideSignedUrl(uploadedSlideId, "download");
    assert.equal(studentViewNew.success, true);
    assert.ok(studentViewNew.url);

    // Rep can delete the slide and course
    TEST_COOKIE_JAR.set(SESSION_COOKIE_NAME, repToken);
    const repDelSlide = await deleteSlide(uploadedSlideId);
    assert.equal(repDelSlide.success, true);
    const repDelCourse = await deleteCourse(createdCourseId);
    assert.equal(repDelCourse.success, true);
  });

  it("Scenario 12: Revoked or downgraded representative role immediately loses access", async () => {
    const repToken = await signSessionJwt({
      id: "usr_rep_1",
      name: "Alex Vance (Course Rep)",
      email: "rep@university.edu",
      role: "COURSE_REP",
      tokenVersion: 1,
    });
    TEST_COOKIE_JAR.set(SESSION_COOKIE_NAME, repToken);

    // Before downgrade, session is valid
    const initialPayload = await verifySessionToken(repToken);
    assert.ok(initialPayload);
    assert.ok(await validateSessionAgainstDb(initialPayload));

    // Downgrade rep to STUDENT in authoritative DB (which also bumps tokenVersion)
    await db.user.updateRole("usr_rep_1", "STUDENT");

    // Existing rep JWT cookie is now rejected by getSession/validateSessionAgainstDb and actions
    assert.equal(await validateSessionAgainstDb(initialPayload), null);

    const resAfterRevoke = await addCourse({
      code: "CS 999",
      title: "Should Fail",
      level: 400,
      semester: 1,
    });
    assert.equal(resAfterRevoke.success, false);
    assert.match(resAfterRevoke.error ?? "", /Unauthorized/);
  });
});
