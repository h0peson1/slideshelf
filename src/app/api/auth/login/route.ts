import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { db } from "@/lib/db";
import { verifyPassword, createSession, type UserRole } from "@/lib/auth";
import { getSupabaseAdmin, isSupabaseConfigured } from "@/lib/supabase";
import { getAuthSecretBytes, isLocalDemoModeAllowed } from "@/lib/env";
import {
  checkLoginRateLimit,
  extractClientIp,
  resetLoginRateLimit,
} from "@/lib/rate-limit";

const loginBodySchema = z.object({
  email: z.string().trim().email("Please enter a valid email address.").max(254),
  password: z.string().min(1, "Password is required.").max(256),
  role: z.enum(["rep", "student"]).optional(),
});

export async function POST(request: NextRequest) {
  try {
    // Fail securely if AUTH_SECRET is missing or weak
    getAuthSecretBytes();

    let rawBody: unknown;
    try {
      rawBody = await request.json();
    } catch {
      return NextResponse.json(
        { error: "Invalid request payload." },
        { status: 400 },
      );
    }

    const parsed = loginBodySchema.safeParse(rawBody);
    if (!parsed.success) {
      return NextResponse.json(
        { error: "Email and password are required." },
        { status: 400 },
      );
    }

    const normalizedEmail = parsed.data.email.toLowerCase();
    const password = parsed.data.password;
    const requestedRole: UserRole =
      parsed.data.role === "student" ? "STUDENT" : "COURSE_REP";

    // Enforce IP + account rate limiting before verifying credentials
    const clientIp = extractClientIp(request.headers);
    const rateLimit = await checkLoginRateLimit(clientIp, normalizedEmail);
    if (!rateLimit.allowed) {
      return NextResponse.json(
        { error: "Too many login attempts. Please try again later." },
        {
          status: 429,
          headers: {
            "Retry-After": String(rateLimit.retryAfterSeconds),
          },
        },
      );
    }

    if (isSupabaseConfigured()) {
      const supabase = getSupabaseAdmin()!;
      const { data: authData, error: authError } =
        await supabase.auth.signInWithPassword({
          email: normalizedEmail,
          password,
        });

      if (authError || !authData.user) {
        if (authError?.code === "email_not_confirmed") {
          return NextResponse.json(
            { error: "Please confirm your email address before signing in." },
            { status: 403 },
          );
        }
        return NextResponse.json(
          { error: "Invalid email or password." },
          { status: 401 },
        );
      }

      const authUser = authData.user;
      let user = await db.user.findUnique({
        where: { email: normalizedEmail },
      });

      // Authoritative role source: public.users.role once a record exists.
      // A brand-new Supabase Auth user may bootstrap only if app_metadata.role === "COURSE_REP".
      let effectiveRole: UserRole | null = null;
      if (user) {
        effectiveRole = user.role;

        // Keep auth.users app_metadata synchronized with authoritative public.users.role
        if (authUser.app_metadata?.role !== effectiveRole) {
          try {
            await supabase.auth.admin.updateUserById(authUser.id, {
              app_metadata: {
                ...(authUser.app_metadata ?? {}),
                role: effectiveRole,
              },
            });
          } catch {
            // Non-fatal sync failure
          }
        }
      } else if (authUser.app_metadata?.role === "COURSE_REP") {
        effectiveRole = "COURSE_REP";
      } else if (authUser.app_metadata?.role === "STUDENT") {
        effectiveRole = "STUDENT";
      }

      if (!effectiveRole) {
        return NextResponse.json(
          {
            error:
              "This account is not authorized for Course Rep access. Grant COURSE_REP role in Supabase first.",
          },
          { status: 403 },
        );
      }

      if (parsed.data.role && effectiveRole !== requestedRole) {
        return NextResponse.json(
          {
            error: `This account is registered as ${effectiveRole === "COURSE_REP" ? "Course Rep" : "Student"}. Please switch tabs.`,
          },
          { status: 403 },
        );
      }

      if (effectiveRole !== "COURSE_REP") {
        return NextResponse.json(
          { error: "Access denied: Course Representative role required." },
          { status: 403 },
        );
      }

      // Ensure a matching row exists in public.users for slide uploaded_by_id foreign keys
      if (!user) {
        const displayName =
          (authUser.user_metadata?.name as string | undefined)?.trim() ||
          (authUser.user_metadata?.full_name as string | undefined)?.trim() ||
          normalizedEmail.split("@")[0];

        user = await db.user.create({
          data: {
            id: authUser.id,
            name: displayName,
            email: normalizedEmail,
            passwordHash: null,
            role: effectiveRole,
          },
        });
      }

      await resetLoginRateLimit(normalizedEmail);

      await createSession({
        id: user.id,
        name: user.name,
        email: user.email,
        role: effectiveRole,
        tokenVersion: user.tokenVersion ?? 1,
      });

      return NextResponse.json({
        success: true,
        user: {
          id: user.id,
          name: user.name,
          email: user.email,
          role: effectiveRole,
        },
        destination: "/rep",
      });
    }

    if (!isLocalDemoModeAllowed()) {
      console.error(
        "Login blocked: Supabase is not configured outside local development mode.",
      );
      return NextResponse.json(
        { error: "Authentication service is not configured." },
        { status: 503 },
      );
    }

    const user = await db.user.findUnique({
      where: { email: normalizedEmail },
    });

    if (!user) {
      return NextResponse.json(
        { error: "Invalid email or password." },
        { status: 401 },
      );
    }

    const passwordValid = user.passwordHash
      ? await verifyPassword(password, user.passwordHash)
      : false;
    if (!passwordValid) {
      return NextResponse.json(
        { error: "Invalid email or password." },
        { status: 401 },
      );
    }

    if (parsed.data.role && user.role !== requestedRole) {
      return NextResponse.json(
        {
          error: `This account is registered as ${user.role === "COURSE_REP" ? "Course Rep" : "Student"}. Please switch tabs.`,
        },
        { status: 403 },
      );
    }

    if (user.role !== "COURSE_REP") {
      return NextResponse.json(
        { error: "Access denied: Course Representative role required." },
        { status: 403 },
      );
    }

    await resetLoginRateLimit(normalizedEmail);

    await createSession({
      id: user.id,
      name: user.name,
      email: user.email,
      role: user.role,
      tokenVersion: user.tokenVersion ?? 1,
    });

    return NextResponse.json({
      success: true,
      user: {
        id: user.id,
        name: user.name,
        email: user.email,
        role: user.role,
      },
      destination: "/rep",
    });
  } catch (error) {
    console.error("Login API error:", error);
    return NextResponse.json(
      { error: "An unexpected error occurred during sign in. Please try again." },
      { status: 500 },
    );
  }
}
