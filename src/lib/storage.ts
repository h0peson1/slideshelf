import path from "path";
import fs from "fs/promises";
import crypto from "crypto";
import { SignJWT, jwtVerify } from "jose";
import { getSupabaseAdmin, isSupabaseConfigured, assertSupabaseConfigured } from "./supabase";
import { getStorageTokenSecretBytes, isLocalDemoModeAllowed } from "./env";

export function getStorageBaseDir(): string {
  if (!isLocalDemoModeAllowed()) {
    throw new Error("Local storage is disabled outside explicit local development mode.");
  }
  if (process.env.SLIDESHELF_LOCAL_STORAGE_DIR) {
    return process.env.SLIDESHELF_LOCAL_STORAGE_DIR;
  }
  return path.join(process.cwd(), "storage");
}

export type StorageDriver = "supabase" | "local";

export type UploadParams = {
  buffer: Buffer;
  fileName: string;
  fileType: string;
  courseCode: string;
  level: number;
  semester: number;
  week: number;
};

export type StorageResult = {
  storagePath: string;
  driver: StorageDriver;
};

export const BUCKET_NAME = "lecture-slides";

const ALLOWED_EXTENSIONS = [".pdf", ".ppt", ".pptx"];
const MAX_FILE_SIZE_BYTES = 50 * 1024 * 1024; // 50MB
const STORAGE_TOKEN_ISSUER = "slideshelf";
const STORAGE_TOKEN_AUDIENCE = "slideshelf:storage";

type SlideFormatType = "PDF" | "PPT" | "PPTX";
type SlideExtension = ".pdf" | ".ppt" | ".pptx";

const FORMAT_RULES: Record<
  SlideExtension,
  { type: SlideFormatType; mimeTypes: string[]; canonicalMime: string }
> = {
  ".pdf": {
    type: "PDF",
    mimeTypes: ["application/pdf"],
    canonicalMime: "application/pdf",
  },
  ".ppt": {
    type: "PPT",
    mimeTypes: ["application/vnd.ms-powerpoint"],
    canonicalMime: "application/vnd.ms-powerpoint",
  },
  ".pptx": {
    type: "PPTX",
    mimeTypes: [
      "application/vnd.openxmlformats-officedocument.presentationml.presentation",
    ],
    canonicalMime:
      "application/vnd.openxmlformats-officedocument.presentationml.presentation",
  },
};

const OLE2_MAGIC = [0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1];
const ZIP_MAGIC = [0x50, 0x4b, 0x03, 0x04];

function startsWithBytes(buffer: Buffer, signature: number[]): boolean {
  if (buffer.length < signature.length) return false;
  for (let i = 0; i < signature.length; i++) {
    if (buffer[i] !== signature[i]) return false;
  }
  return true;
}

/**
 * Inspects file magic bytes and structural markers to identify the true format.
 */
export function detectMagicFileType(buffer: Buffer): SlideFormatType | null {
  if (!buffer || buffer.length < 8) {
    return null;
  }

  // PDF: "%PDF-<digit>"
  if (
    buffer[0] === 0x25 &&
    buffer[1] === 0x50 &&
    buffer[2] === 0x44 &&
    buffer[3] === 0x46 &&
    buffer[4] === 0x2d &&
    buffer[5] >= 0x30 &&
    buffer[5] <= 0x39
  ) {
    return "PDF";
  }

  // Legacy PowerPoint (.ppt): OLE2 Compound File Binary Format
  if (startsWithBytes(buffer, OLE2_MAGIC)) {
    return "PPT";
  }

  // Modern PowerPoint (.pptx): ZIP container with OOXML Content Types + ppt/ directory
  if (buffer.length >= 30 && startsWithBytes(buffer, ZIP_MAGIC)) {
    if (
      buffer.includes(Buffer.from("[Content_Types].xml")) &&
      buffer.includes(Buffer.from("ppt/"))
    ) {
      return "PPTX";
    }
  }

  return null;
}

/**
 * Sanitizes client-provided display filenames without trusting path segments.
 */
export function sanitizeDisplayFileName(
  rawFileName: string,
  expectedExt: SlideExtension,
): string {
  const posixBase = path.posix.basename(rawFileName || "");
  const base = path.win32.basename(posixBase);
  const cleaned = base
    .replace(/[\x00-\x1f\x7f"<>|:*?\\/]/g, "_")
    .replace(/\.\.+/g, ".")
    .trim();

  if (!cleaned || cleaned === "." || cleaned === "..") {
    return `lecture-slide${expectedExt}`;
  }

  const parsed = path.parse(cleaned);
  const stem = (parsed.name || "lecture-slide").slice(0, 160).trim() || "lecture-slide";
  return `${stem}${expectedExt}`;
}

export type SlideValidationResult = {
  valid: boolean;
  error?: string;
  detectedType: SlideFormatType;
  canonicalMimeType: string;
  sanitizedFileName: string;
};

/**
 * Validates uploaded file size, extension, declared MIME type, and magic-byte signature.
 */
export function validateSlideFile(
  fileName: string,
  mimeType: string,
  sizeBytes: number,
  buffer?: Buffer,
): SlideValidationResult {
  const defaultInvalid = (error: string): SlideValidationResult => ({
    valid: false,
    error,
    detectedType: "PDF",
    canonicalMimeType: "application/pdf",
    sanitizedFileName: "lecture-slide.pdf",
  });

  if (!Number.isFinite(sizeBytes) || sizeBytes <= 0) {
    return defaultInvalid("Uploaded file is empty.");
  }

  if (sizeBytes > MAX_FILE_SIZE_BYTES) {
    return defaultInvalid(
      `File exceeds maximum allowed size of 50MB (${(sizeBytes / (1024 * 1024)).toFixed(1)}MB).`,
    );
  }

  const ext = path.extname(fileName || "").toLowerCase() as SlideExtension;
  if (!ALLOWED_EXTENSIONS.includes(ext)) {
    return defaultInvalid(
      `Unsupported file format '${ext || "unknown"}'. Only PDF (.pdf) and PowerPoint (.ppt, .pptx) files are accepted.`,
    );
  }

  const rule = FORMAT_RULES[ext];
  const normalizedMime = (mimeType || "").split(";")[0].trim().toLowerCase();
  if (!rule.mimeTypes.includes(normalizedMime)) {
    return defaultInvalid(
      `File MIME type '${normalizedMime || "unknown"}' does not match the '${ext}' extension.`,
    );
  }

  if (!buffer || buffer.length === 0) {
    return defaultInvalid("Uploaded file content is empty or unreadable.");
  }

  if (buffer.length !== sizeBytes) {
    return defaultInvalid("Uploaded file size mismatch.");
  }

  const magicType = detectMagicFileType(buffer);
  if (!magicType || magicType !== rule.type) {
    return defaultInvalid(
      `File content does not match a valid ${rule.type} document.`,
    );
  }

  return {
    valid: true,
    detectedType: rule.type,
    canonicalMimeType: rule.canonicalMime,
    sanitizedFileName: sanitizeDisplayFileName(fileName, ext),
  };
}

/**
 * Constructs a safe server-side storage path using a random UUID (no client filename characters).
 */
export function generateStoragePath(
  level: number,
  semester: number,
  courseCode: string,
  week: number,
  fileName: string,
): string {
  const sanitizedCourse = courseCode.replace(/[^a-zA-Z0-9_-]/g, "-").toLowerCase();
  const ext = path.extname(fileName || "").toLowerCase();
  const safeExt = ALLOWED_EXTENSIONS.includes(ext) ? ext : ".pdf";
  const weekFormatted = `week-${String(week).padStart(2, "0")}`;

  return `slides/level-${level}/semester-${semester}/${sanitizedCourse}/${weekFormatted}/${crypto.randomUUID()}${safeExt}`;
}

/**
 * Uploads a file to Supabase Storage (bucket: lecture-slides) or local fallback driver
 */
export async function uploadSlideFile(params: UploadParams): Promise<StorageResult> {
  const validation = validateSlideFile(
    params.fileName,
    params.fileType,
    params.buffer.byteLength,
    params.buffer,
  );
  if (!validation.valid) {
    throw new Error(validation.error || "Invalid slide file.");
  }

  const storagePath = generateStoragePath(
    params.level,
    params.semester,
    params.courseCode,
    params.week,
    validation.sanitizedFileName,
  );

  if (isSupabaseConfigured()) {
    const supabase = getSupabaseAdmin()!;
    const { error: uploadError } = await supabase.storage
      .from(BUCKET_NAME)
      .upload(storagePath, params.buffer, {
        contentType: validation.canonicalMimeType,
        upsert: false,
      });

    if (uploadError) {
      throw new Error(`Supabase Storage upload error: ${uploadError.message}`);
    }

    return { storagePath, driver: "supabase" };
  }

  // Local fallback storage driver
  const localFullPath = path.join(/*turbopackIgnore: true*/ getStorageBaseDir(), storagePath);
  try {
    await fs.mkdir(path.dirname(localFullPath), { recursive: true });
    await fs.writeFile(localFullPath, params.buffer);
  } catch (fsErr) {
    console.warn("Local storage write warning (ephemeral serverless environment):", fsErr);
  }

  return { storagePath, driver: "local" };
}

/**
 * Deletes a file from Supabase Storage or local storage
 */
export async function deleteSlideFile(storagePath: string): Promise<void> {
  if (isSupabaseConfigured()) {
    const supabase = getSupabaseAdmin()!;
    const { error } = await supabase.storage
      .from(BUCKET_NAME)
      .remove([storagePath]);

    if (error) {
      console.warn("Supabase Storage delete warning:", error.message);
    }
    return;
  }

  // Local fallback deletion
  const baseDir = getStorageBaseDir();
  try {
    const localFullPath = path.join(/*turbopackIgnore: true*/ baseDir, storagePath);
    await fs.unlink(localFullPath);
  } catch (err) {
    console.warn("Local storage delete error (file may already be gone):", err);
  }
}

/**
 * Generates a secure, temporary signed access URL (15 mins) for viewing or downloading slides
 */
export async function getSignedSlideUrl(
  storagePath: string,
  originalFileName: string,
  mode: "view" | "download" = "view",
): Promise<string> {
  const isDownload = mode === "download";

  if (isSupabaseConfigured()) {
    const supabase = getSupabaseAdmin()!;
    const { data, error } = await supabase.storage
      .from(BUCKET_NAME)
      .createSignedUrl(storagePath, 15 * 60, {
        download: isDownload ? originalFileName : false,
      });

    if (error || !data?.signedUrl) {
      throw new Error(`Supabase signed URL error: ${error?.message ?? "No signed URL returned"}`);
    }

    return data.signedUrl;
  }

  // Local driver: Generate signed HMAC/JWT token for internal serve endpoint
  if (!isLocalDemoModeAllowed()) {
    assertSupabaseConfigured();
    throw new Error("Local storage URL generation is disabled outside local development mode.");
  }

  const token = await new SignJWT({
    path: storagePath,
    name: originalFileName,
    mode,
  })
    .setProtectedHeader({ alg: "HS256" })
    .setIssuer(STORAGE_TOKEN_ISSUER)
    .setAudience(STORAGE_TOKEN_AUDIENCE)
    .setIssuedAt()
    .setExpirationTime("15m")
    .sign(getStorageTokenSecretBytes());

  const baseUrl = process.env.NEXT_PUBLIC_APP_URL || "http://localhost:3000";
  return `${baseUrl}/api/storage/serve?token=${encodeURIComponent(token)}`;
}

/**
 * Verifies a local storage temporary access token
 */
export async function verifyLocalStorageToken(token: string) {
  const secretBytes = getStorageTokenSecretBytes();
  try {
    const { payload } = await jwtVerify(token, secretBytes, {
      algorithms: ["HS256"],
      issuer: STORAGE_TOKEN_ISSUER,
      audience: STORAGE_TOKEN_AUDIENCE,
    });
    if (
      typeof payload.path !== "string" ||
      typeof payload.name !== "string" ||
      (payload.mode !== "view" && payload.mode !== "download")
    ) {
      return null;
    }
    return {
      path: payload.path,
      name: payload.name,
      mode: payload.mode,
    };
  } catch {
    return null;
  }
}
