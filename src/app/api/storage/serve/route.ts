import { NextRequest, NextResponse } from "next/server";
import path from "path";
import fs from "fs/promises";
import {
  verifyLocalStorageToken,
  getStorageBaseDir,
  sanitizeDisplayFileName,
} from "@/lib/storage";
import { isLocalDemoModeAllowed } from "@/lib/env";

const MIME_BY_EXT: Record<string, string> = {
  ".pdf": "application/pdf",
  ".ppt": "application/vnd.ms-powerpoint",
  ".pptx":
    "application/vnd.openxmlformats-officedocument.presentationml.presentation",
};

export async function GET(request: NextRequest) {
  if (!isLocalDemoModeAllowed()) {
    return new NextResponse("File not found.", { status: 404 });
  }

  const token = request.nextUrl.searchParams.get("token");
  if (!token) {
    return new NextResponse("Access denied: missing token.", { status: 401 });
  }

  const verified = await verifyLocalStorageToken(token);
  if (!verified) {
    return new NextResponse("Access expired or invalid token.", { status: 403 });
  }

  let baseDir: string;
  try {
    baseDir = path.resolve(getStorageBaseDir());
  } catch {
    return new NextResponse("File not found.", { status: 404 });
  }

  const relativePath = verified.path.replace(/\\/g, "/").replace(/^\/+/, "");
  const fullPath = path.resolve(baseDir, relativePath);

  // Strict containment check to prevent path traversal
  if (!fullPath.startsWith(`${baseDir}${path.sep}`)) {
    return new NextResponse("Access denied.", { status: 403 });
  }

  let fileBuffer: Buffer;
  try {
    fileBuffer = await fs.readFile(fullPath);
  } catch {
    return new NextResponse("File not found.", { status: 404 });
  }

  const ext = path.extname(verified.name).toLowerCase();
  const contentType = MIME_BY_EXT[ext];
  if (!contentType) {
    return new NextResponse("Unsupported file type.", { status: 400 });
  }

  const safeName = sanitizeDisplayFileName(
    verified.name,
    ext as ".pdf" | ".ppt" | ".pptx",
  );
  const asciiFallback = safeName.replace(/[^a-zA-Z0-9._-]/g, "_");
  const disposition =
    verified.mode === "download"
      ? `attachment; filename="${asciiFallback}"; filename*=UTF-8''${encodeURIComponent(safeName)}`
      : "inline";

  return new NextResponse(new Uint8Array(fileBuffer), {
    headers: {
      "Content-Type": contentType,
      "Content-Disposition": disposition,
      "X-Content-Type-Options": "nosniff",
      "Cache-Control": "private, max-age=900",
    },
  });
}
