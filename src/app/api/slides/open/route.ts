import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { db } from "@/lib/db";
import { getSignedSlideUrl } from "@/lib/storage";

const slideIdSchema = z
  .string()
  .trim()
  .min(1, "Slide ID is required.")
  .max(128, "Invalid slide ID.")
  .regex(/^[a-zA-Z0-9_-]+$/, "Invalid slide ID format.");

const modeSchema = z.enum(["view", "download"]).default("view");

/**
 * Public slide access endpoint (no student authentication required).
 * Validates slide ID, fetches metadata, generates a short-lived signed URL,
 * and redirects the browser without exposing raw storage URLs upfront.
 */
export async function GET(request: NextRequest) {
  const rawId = request.nextUrl.searchParams.get("id");
  const parsedId = slideIdSchema.safeParse(rawId);
  if (!parsedId.success) {
    return new NextResponse("Invalid slide identifier.", { status: 400 });
  }

  const rawMode = request.nextUrl.searchParams.get("mode");
  const parsedMode = modeSchema.safeParse(rawMode ?? undefined);
  if (!parsedMode.success) {
    return new NextResponse("Invalid access mode.", { status: 400 });
  }

  try {
    const slide = await db.slide.findUnique({
      where: { id: parsedId.data },
    });

    if (!slide) {
      return new NextResponse("Slide not found.", { status: 404 });
    }

    const signedUrl = await getSignedSlideUrl(
      slide.storagePath,
      slide.fileName,
      parsedMode.data,
    );

    const response = NextResponse.redirect(signedUrl, { status: 302 });
    response.headers.set("Cache-Control", "no-store");
    response.headers.set("Referrer-Policy", "no-referrer");
    return response;
  } catch (error) {
    console.error("Slide open endpoint error:", error);
    return new NextResponse("Could not retrieve slide.", { status: 500 });
  }
}
