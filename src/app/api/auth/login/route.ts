import { NextRequest, NextResponse } from "next/server";
import { db } from "@/lib/db";
import { verifyPassword, createSession, UserRole } from "@/lib/auth";
import { getSupabaseAdmin, isSupabaseConfigured } from "@/lib/supabase";
import { getAuthSecretBytes, isLocalDemoModeAllowed } from "@/lib/env";

export async function POST(request: NextRequest) {
  try {
    // Fail securely if AUTH_SECRET is missing or weak
    getAuthSecretBytes();

    const body = await request.json();
    const { email, password, role } = body;

    if (!email || !password) {
      return NextResponse.json(
        { error: "Email and password are required." },
        { status: 400 },
      );
    }

    const normalizedEmail = String(email).trim().toLowerCase();
    const requestedRole = role === "rep" ? "COURSE_REP" : "STUDENT";

    if (isSupabaseConfigured()) {
      const supabase = getSupabaseAdmin()!;
      const { data: authData, error: authError } = await supabase.auth.signInWithPassword({
        email: normalizedEmail,
        password: String(password),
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
      const appRole = authUser.app_metadata?.role as UserRole | undefined;
      let user = await db.user.findUnique({
        where: { email: normalizedEmail },
      });

      const effectiveRole: UserRole | null =
        appRole === "COURSE_REP" || user?.role === "COURSE_REP"
          ? "COURSE_REP"
          : appRole === "STUDENT" || user?.role === "STUDENT"
            ? "STUDENT"
            : null;

      if (!effectiveRole) {
        return NextResponse.json(
          {
            error:
              "This account is not authorized for Course Rep access. Grant COURSE_REP role in Supabase first.",
          },
          { status: 403 },
        );
      }

      if (role && effectiveRole !== requestedRole) {
        return NextResponse.json(
          {
            error: `This account is registered as ${effectiveRole === "COURSE_REP" ? "Course Rep" : "Student"}. Please switch tabs.`,
          },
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
            passwordHash: "!supabase-auth",
            role: effectiveRole,
          },
        });
      }

      await createSession({
        id: user.id,
        name: user.name,
        email: user.email,
        role: effectiveRole,
        tokenVersion: user.tokenVersion ?? 1,
      });

      const destination = effectiveRole === "COURSE_REP" ? "/rep" : "/student";
      return NextResponse.json({
        success: true,
        user: {
          id: user.id,
          name: user.name,
          email: user.email,
          role: effectiveRole,
        },
        destination,
      });
    }

    if (!isLocalDemoModeAllowed()) {
      console.error("Login blocked: Supabase is not configured outside local development mode.");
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

    const passwordValid = await verifyPassword(password, user.passwordHash);
    if (!passwordValid) {
      return NextResponse.json(
        { error: "Invalid email or password." },
        { status: 401 },
      );
    }

    // If a specific role was chosen in the UI, verify compatibility
    if (role && user.role !== requestedRole) {
      return NextResponse.json(
        {
          error: `This account is registered as ${user.role === "COURSE_REP" ? "Course Rep" : "Student"}. Please switch tabs.`,
        },
        { status: 403 },
      );
    }

    await createSession({
      id: user.id,
      name: user.name,
      email: user.email,
      role: user.role as UserRole,
      tokenVersion: user.tokenVersion ?? 1,
    });

    const destination = user.role === "COURSE_REP" ? "/rep" : "/student";
    return NextResponse.json({
      success: true,
      user: {
        id: user.id,
        name: user.name,
        email: user.email,
        role: user.role,
      },
      destination,
    });
  } catch (error) {
    console.error("Login API error:", error);
    return NextResponse.json(
      { error: "An unexpected error occurred during sign in. Please try again." },
      { status: 500 },
    );
  }
}
