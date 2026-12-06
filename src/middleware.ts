import { NextResponse } from "next/server";
import type { NextRequest } from "next/server";
import { getAuthSecretBytes } from "./lib/env";
import { sanitizeRedirectPath } from "./lib/redirect";
import { SESSION_COOKIE_NAME, verifySessionToken } from "./lib/session-token";

export async function middleware(request: NextRequest) {
  const { pathname } = request.nextUrl;
  const sessionCookie = request.cookies.get(SESSION_COOKIE_NAME)?.value;

  let sessionUser: { id: string; role: "STUDENT" | "COURSE_REP" } | null = null;
  if (sessionCookie) {
    try {
      const verified = await verifySessionToken(sessionCookie);
      if (verified) {
        sessionUser = { id: verified.id, role: verified.role };
      }
    } catch (error) {
      console.error("Middleware auth configuration error:", error);
      return new NextResponse("Server authentication configuration error.", {
        status: 500,
      });
    }
  }

  // If user is on /login and already logged in as Course Rep, redirect to /rep
  if (pathname === "/login" && sessionUser?.role === "COURSE_REP") {
    return NextResponse.redirect(new URL("/rep", request.url));
  }

  // Course Rep Desk Protection (Admin only)
  if (pathname.startsWith("/rep")) {
    try {
      // Fail closed if AUTH_SECRET is missing or weak, even when unauthenticated
      getAuthSecretBytes();
    } catch (error) {
      console.error("Middleware auth configuration error:", error);
      return new NextResponse("Server authentication configuration error.", {
        status: 500,
      });
    }

    if (!sessionUser || sessionUser.role !== "COURSE_REP") {
      const loginUrl = new URL("/login", request.url);
      loginUrl.searchParams.set("from", sanitizeRedirectPath(pathname, "/rep"));
      return NextResponse.redirect(loginUrl);
    }
  }

  return NextResponse.next();
}

export const config = {
  matcher: ["/login", "/rep/:path*"],
};
