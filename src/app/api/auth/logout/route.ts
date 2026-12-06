import { NextResponse } from "next/server";
import { destroySession, getSession } from "@/lib/auth";
import { db } from "@/lib/db";

async function invalidateCurrentSession() {
  try {
    const session = await getSession();
    if (session) {
      await db.user.incrementTokenVersion(session.id);
    }
  } catch {
    // Still clear cookie even if DB invalidation fails
  }
  await destroySession();
}

export async function POST() {
  await invalidateCurrentSession();
  return NextResponse.json({ success: true, redirect: "/login" });
}

export async function GET(request: Request) {
  await invalidateCurrentSession();
  const url = new URL("/login", request.url);
  return NextResponse.redirect(url);
}
